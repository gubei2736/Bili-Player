import Database from '@tauri-apps/plugin-sql'
import * as schema from '@bbplayer/shared-core/db/schema'
import { DatabaseQueries, drizzle } from '@bbplayer/shared-core/db'
import type { StateStorage } from '@bbplayer/shared-core'

let dbInstance: ReturnType<typeof drizzle> | null = null
let queriesInstance: DatabaseQueries | null = null
let sqliteConnectionPromise: Promise<Database> | null = null

const INIT_SQL_TABLES = [
	`CREATE TABLE IF NOT EXISTS artists (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    avatar_url TEXT,
    signature TEXT,
    source TEXT NOT NULL,
    remote_id TEXT,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
  );`,
	`CREATE UNIQUE INDEX IF NOT EXISTS source_remote_id_unq ON artists (source, remote_id) WHERE source != 'local';`,
	`CREATE UNIQUE INDEX IF NOT EXISTS local_artist_unq ON artists (name) WHERE source = 'local';`,
	`CREATE TABLE IF NOT EXISTS tracks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    unique_key TEXT UNIQUE NOT NULL,
    title TEXT NOT NULL,
    artist_id INTEGER REFERENCES artists(id) ON DELETE SET NULL,
    cover_url TEXT,
    duration INTEGER,
    source TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
  );`,
	`CREATE TABLE IF NOT EXISTS play_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    start_time INTEGER NOT NULL,
    duration_played INTEGER NOT NULL,
    completed INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
  );`,
	`CREATE TABLE IF NOT EXISTS playlists (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    author_id INTEGER REFERENCES artists(id) ON DELETE SET NULL,
    description TEXT,
    cover_url TEXT,
    item_count INTEGER NOT NULL DEFAULT 0,
    type TEXT NOT NULL,
    player_preference TEXT NOT NULL DEFAULT 'inherit',
    remote_sync_id INTEGER,
    last_synced_at INTEGER,
    share_id TEXT,
    share_role TEXT,
    last_share_sync_at INTEGER,
    is_pinned INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
  );`,
	`CREATE TABLE IF NOT EXISTS dynamic_playlist_sources (
    playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    source_playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    PRIMARY KEY (playlist_id, source_playlist_id)
  );`,
	`CREATE TABLE IF NOT EXISTS playlist_tracks (
    playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    sort_key TEXT NOT NULL,
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    PRIMARY KEY (playlist_id, track_id)
  );`,
	`CREATE TABLE IF NOT EXISTS bilibili_metadata (
    track_id INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
    bvid TEXT NOT NULL,
    cid INTEGER,
    is_multi_page INTEGER NOT NULL,
    main_track_title TEXT,
    video_is_valid INTEGER NOT NULL DEFAULT 1
  );`,
	`CREATE TABLE IF NOT EXISTS local_metadata (
    track_id INTEGER PRIMARY KEY REFERENCES tracks(id) ON DELETE CASCADE,
    local_path TEXT NOT NULL
  );`,
	`CREATE TABLE IF NOT EXISTS playlist_sync_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    operation TEXT NOT NULL,
    payload TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    operation_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
    created_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
  );`,
	`CREATE TABLE IF NOT EXISTS lyrics_cache (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    track_key TEXT NOT NULL UNIQUE,
    spl_content TEXT,
    lrc_content TEXT,
    source TEXT,
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
  );`,
	`CREATE TABLE IF NOT EXISTS kv_state_store (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
  );`,
]

const MIGRATE_AND_CLEAN_LOCALSTORAGE_KEYS = new Set([
	'bbplayer_playlist_store',
	'bbplayer_custom_library_playlists',
	'bili_player_queue_store',
	'bbplayer_history_store',
	'bbplayer_play_history',
	'bbplayer_auth_store',
	'bbplayer_skin_store',
	'bbplayer-external-music-storage',
	'bbplayer-external-music-bindings',
])

const SQLITE_WRITE_DEBOUNCE_MS = 400
let activeFlushFn: (() => Promise<void>) | null = null

/**
 * 立即将所有防抖缓冲区中尚未落盘的状态刷入 SQLite（窗口关闭/退出前调用）
 */
export async function flushDesktopSqliteStorage(): Promise<void> {
	if (activeFlushFn) {
		await activeFlushFn()
	}
}

async function getSqliteConnection(): Promise<Database> {
	if (!sqliteConnectionPromise) {
		sqliteConnectionPromise = (async () => {
			const sqlite = await Database.load('sqlite:bbplayer.db')
			for (const ddl of INIT_SQL_TABLES) {
				await sqlite.execute(ddl)
			}
			return sqlite
		})()
	}
	return sqliteConnectionPromise
}

/**
 * 基于 Tauri SQLite (kv_state_store) 的异步 StateStorage 适配器，
 * 自动兼容并无损迁移历史 localStorage 数据，彻底解除 WebView 5~10MB 配额与主线程序列化卡顿限制。
 */
export function createDesktopSqliteStateStorage(): StateStorage {
	const writeQueue = new Map<string, Promise<void>>()
	const pendingWrites = new Map<
		string,
		{ value: string; timer: ReturnType<typeof setTimeout> }
	>()

	const enqueueWrite = (key: string, task: () => Promise<void>): Promise<void> => {
		const prev = writeQueue.get(key) ?? Promise.resolve()
		const next = prev.catch(() => {}).then(task)
		writeQueue.set(key, next)
		return next
	}

	const writeKeyNow = async (name: string, value: string): Promise<void> => {
		try {
			const sqlite = await getSqliteConnection()
			await enqueueWrite(name, async () => {
				await sqlite.execute(
					'INSERT INTO kv_state_store (key, value, updated_at) VALUES ($1, $2, $3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
					[name, value, Date.now()],
				)
			})
			if (
				MIGRATE_AND_CLEAN_LOCALSTORAGE_KEYS.has(name) &&
				typeof window !== 'undefined' &&
				window.localStorage
			) {
				try {
					window.localStorage.removeItem(name)
				} catch {}
			}
		} catch (err) {
			console.warn(
				`[DesktopDb] 写入 SQLite 状态 ${name} 失败，尝试兜底 localStorage:`,
				err,
			)
			try {
				if (typeof window !== 'undefined' && window.localStorage) {
					window.localStorage.setItem(name, value)
				}
			} catch {}
		}
	}

	const flushAllPending = async (): Promise<void> => {
		const snapshot = Array.from(pendingWrites.entries())
		pendingWrites.clear()
		const tasks: Promise<void>[] = []
		for (const [key, entry] of snapshot) {
			clearTimeout(entry.timer)
			tasks.push(writeKeyNow(key, entry.value))
		}
		await Promise.allSettled([...tasks, ...Array.from(writeQueue.values())])
	}

	activeFlushFn = flushAllPending

	if (typeof window !== 'undefined') {
		const handlePageUnload = () => {
			flushAllPending().catch(() => {})
		}
		window.addEventListener('pagehide', handlePageUnload)
		window.addEventListener('beforeunload', handlePageUnload)
	}

	return {
		getItem: async (name: string): Promise<string | null> => {
			const pending = pendingWrites.get(name)
			if (pending) {
				return pending.value
			}
			try {
				const sqlite = await getSqliteConnection()
				const rows = await sqlite.select<{ value: string }[]>(
					'SELECT value FROM kv_state_store WHERE key = $1 LIMIT 1',
					[name],
				)
				if (rows.length > 0 && rows[0]?.value !== undefined) {
					return rows[0].value
				}

				// 兼容迁移：从旧 localStorage 读取后异步转存至 SQLite，随后清理旧大容量/敏感键
				if (typeof window !== 'undefined' && window.localStorage) {
					const legacy = window.localStorage.getItem(name)
					if (legacy !== null) {
						await enqueueWrite(name, async () => {
							await sqlite.execute(
								'INSERT INTO kv_state_store (key, value, updated_at) VALUES ($1, $2, $3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
								[name, legacy, Date.now()],
							)
						})
						if (MIGRATE_AND_CLEAN_LOCALSTORAGE_KEYS.has(name)) {
							try {
								window.localStorage.removeItem(name)
							} catch {}
						}
						return legacy
					}
				}
				return null
			} catch (err) {
				console.warn(`[DesktopDb] 读取状态 ${name} 回退 localStorage:`, err)
				try {
					return typeof window !== 'undefined' ? window.localStorage.getItem(name) : null
				} catch {
					return null
				}
			}
		},

		setItem: async (name: string, value: string): Promise<void> => {
			const existing = pendingWrites.get(name)
			if (existing) {
				clearTimeout(existing.timer)
			}
			const timer = setTimeout(() => {
				const latest = pendingWrites.get(name)
				if (latest && latest.timer === timer) {
					pendingWrites.delete(name)
					writeKeyNow(name, latest.value).catch(() => {})
				}
			}, SQLITE_WRITE_DEBOUNCE_MS)
			pendingWrites.set(name, { value, timer })
		},

		removeItem: async (name: string): Promise<void> => {
			const existing = pendingWrites.get(name)
			if (existing) {
				clearTimeout(existing.timer)
				pendingWrites.delete(name)
			}
			try {
				const sqlite = await getSqliteConnection()
				await enqueueWrite(name, async () => {
					await sqlite.execute('DELETE FROM kv_state_store WHERE key = $1', [name])
				})
			} catch {}
			try {
				if (typeof window !== 'undefined' && window.localStorage) {
					window.localStorage.removeItem(name)
				}
			} catch {}
		},
	}
}

export async function initDesktopDatabase(): Promise<{
	db: ReturnType<typeof drizzle>
	queries: DatabaseQueries
}> {
	if (dbInstance && queriesInstance) {
		return { db: dbInstance, queries: queriesInstance }
	}

	try {
		const sqlite = await getSqliteConnection()

		const db = drizzle(
			async (sqlQuery: string, params: unknown[], method: 'all' | 'run' | 'get' | 'values') => {
				try {
					if (method === 'all' || method === 'values') {
						const rows = await sqlite.select<Record<string, unknown>[]>(
							sqlQuery,
							params as any[],
						)
						const values = rows.map((r) => Object.values(r))
						return { rows: method === 'values' ? values : (rows as any) }
					} else {
						await sqlite.execute(sqlQuery, params as any[])
						return { rows: [] }
					}
				} catch (err) {
					console.error('[DesktopDb] SQL Execution error:', err, sqlQuery, params)
					throw err
				}
			},
			{ schema },
		)

		dbInstance = db
		queriesInstance = new DatabaseQueries(db as any)

		console.log('[DesktopDb] SQLite database initialized successfully.')
		return { db, queries: queriesInstance }
	} catch (error) {
		console.warn(
			'[DesktopDb] Fallback or error initializing Tauri SQLite plugin:',
			error,
		)
		throw error
	}
}

export function getDatabaseQueries(): DatabaseQueries | null {
	return queriesInstance
}
