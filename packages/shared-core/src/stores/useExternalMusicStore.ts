import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type {
	ExternalAccountInfo,
	ExternalMusicPlatform,
	ExternalPlaylistSummary,
	ExternalTrackBiliBinding,
	ExternalTrackItem,
} from '../types/externalMusic'
import type { BilibiliTrack } from '../types/media'
import {
	getDefaultStateStorage,
	getSecureCredentialStorage,
} from './storage'

const EXTERNAL_SECRET_PREFIX = 'external_cookie_'

interface ExternalAccountSecretPayload {
	cookie: string
	gTk?: string
}

function getSecretKey(platform: ExternalMusicPlatform): string {
	return `${EXTERNAL_SECRET_PREFIX}${platform}`
}

function stripAccountSecret(
	account: ExternalAccountInfo | null,
): ExternalAccountInfo | null {
	if (!account) return null
	return {
		...account,
		cookie: '',
		gTk: undefined,
	}
}

/**
 * 构造外部歌单曲目搜索 B 站音源时的统一关键词（采用「曲名-歌手」格式，无有效歌手时回退为曲名）。
 */
export function formatExternalTrackSearchKeyword(
	track: Pick<ExternalTrackItem, 'title' | 'artist' | 'artists'>,
): string {
	const title = String(track.title || '').trim()
	const primaryArtist = String(track.artists?.[0] || track.artist || '').trim()
	if (title && primaryArtist && primaryArtist !== '未知歌手') {
		return `${title}-${primaryArtist}`
	}
	return title || primaryArtist
}

/**
 * 根据外部歌单曲目与已绑定的 B 站目标音源构建可直接播放/导出的 BilibiliTrack。
 */
export function buildBilibiliTrackFromExternal(
	item: ExternalTrackItem,
	binding: ExternalTrackBiliBinding,
): BilibiliTrack {
	const pageSuffix = binding.pageIndex ? binding.pageIndex : 0
	return {
		id: Date.now() + Math.floor(Math.random() * 1000),
		uniqueKey: `ext_${item.sourceKey}_${binding.bvid}_${pageSuffix}`,
		title: item.title,
		artist: {
			id: 0,
			name: item.artist || binding.biliAuthor || '未知歌手',
			source: 'bilibili',
			createdAt: new Date(),
			updatedAt: new Date(),
		},
		coverUrl:
			item.coverUrl ||
			binding.biliCoverUrl ||
			'https://i0.hdslb.com/bfs/archive/placeholder.jpg',
		duration: binding.biliDuration || item.duration || 180,
		source: 'bilibili',
		createdAt: new Date(),
		updatedAt: new Date(),
		bilibiliMetadata: {
			bvid: binding.bvid,
			cid: binding.cid ?? null,
			isMultiPage: Boolean(binding.isMultiPage),
			videoIsValid: !binding.invalid,
			mainTrackTitle: binding.biliTitle,
			pageIndex: binding.pageIndex,
			pagePart: binding.pagePart,
			externalSourceKey: item.sourceKey,
		},
	}
}

export interface ExternalBindingsState {
	bindings: Record<string, ExternalTrackBiliBinding>

	setBinding: (sourceKey: string, binding: ExternalTrackBiliBinding) => void
	setBindingsBatch: (entries: Array<[string, ExternalTrackBiliBinding]>) => void
	removeBinding: (sourceKey: string) => void
	markBindingInvalid: (sourceKey: string, reason?: string) => void
	getBinding: (sourceKey: string) => ExternalTrackBiliBinding | undefined
}

/**
 * 独立于歌单大体积快照的高频轻量绑定 Store：
 * 修改/新增单条 B 站音源绑定时不再触发包含数千首歌单曲目的全量 JSON 序列化与落盘。
 */
export const useExternalBindingsStore = create<ExternalBindingsState>()(
	persist(
		(set, get) => ({
			bindings: {},

			setBinding: (sourceKey, binding) => {
				set((state) => ({
					bindings: {
						...state.bindings,
						[sourceKey]: {
							...binding,
							sourceKey,
							boundAt: binding.boundAt || Date.now(),
							invalid: false,
							invalidReason: undefined,
						},
					},
				}))
			},

			setBindingsBatch: (entries) => {
				if (entries.length === 0) return
				set((state) => {
					const next = { ...state.bindings }
					for (const [sourceKey, binding] of entries) {
						next[sourceKey] = {
							...binding,
							sourceKey,
							boundAt: binding.boundAt || Date.now(),
							invalid: false,
							invalidReason: undefined,
						}
					}
					return { bindings: next }
				})
			},

			removeBinding: (sourceKey) => {
				set((state) => {
					if (!state.bindings[sourceKey]) return state
					const nextBindings = { ...state.bindings }
					delete nextBindings[sourceKey]
					return { bindings: nextBindings }
				})
			},

			markBindingInvalid: (sourceKey, reason) => {
				set((state) => {
					const existing = state.bindings[sourceKey]
					if (!existing) return state
					if (existing.invalid && existing.invalidReason === reason) return state
					return {
						bindings: {
							...state.bindings,
							[sourceKey]: {
								...existing,
								invalid: true,
								invalidReason: reason || 'B 站目标稿件已失效或不可访问',
							},
						},
					}
				})
			},

			getBinding: (sourceKey) => {
				return get().bindings[sourceKey]
			},
		}),
		{
			name: 'bbplayer-external-music-bindings',
			storage: createJSONStorage(() => getDefaultStateStorage()),
		},
	),
)

export interface ExternalMusicState {
	accounts: Record<ExternalMusicPlatform, ExternalAccountInfo | null>
	playlists: Record<ExternalMusicPlatform, ExternalPlaylistSummary[]>
	lastSyncedAt: Record<ExternalMusicPlatform, number | null>
	// 兼容旧调用的只读/命令式访问；高频 UI 建议直接订阅 useExternalBindingsStore
	bindings: Record<string, ExternalTrackBiliBinding>

	setAccount: (platform: ExternalMusicPlatform, account: ExternalAccountInfo) => void
	updateAccountProfile: (
		platform: ExternalMusicPlatform,
		profile: { nickname?: string; avatarUrl?: string },
	) => void
	hydrateAccountSecrets: () => Promise<void>
	logoutPlatform: (platform: ExternalMusicPlatform) => void
	setPlaylists: (
		platform: ExternalMusicPlatform,
		incoming: ExternalPlaylistSummary[],
	) => void
	setPlaylistTracks: (
		platform: ExternalMusicPlatform,
		playlistId: string,
		tracks: ExternalTrackItem[],
	) => void
	setBinding: (sourceKey: string, binding: ExternalTrackBiliBinding) => void
	removeBinding: (sourceKey: string) => void
	markBindingInvalid: (sourceKey: string, reason?: string) => void
	getBinding: (sourceKey: string) => ExternalTrackBiliBinding | undefined
}

async function persistPlatformSecret(
	platform: ExternalMusicPlatform,
	account: ExternalAccountInfo,
): Promise<void> {
	const sec = getSecureCredentialStorage()
	if (!sec) return
	if (!account.cookie) return
	const payload: ExternalAccountSecretPayload = {
		cookie: account.cookie,
		gTk: account.gTk,
	}
	await sec.setSecret(getSecretKey(platform), JSON.stringify(payload)).catch(() => {})
}

export const useExternalMusicStore = create<ExternalMusicState>()(
	persist(
		(set) => ({
			accounts: {
				netease: null,
				qqmusic: null,
			},
			playlists: {
				netease: [],
				qqmusic: [],
			},
			lastSyncedAt: {
				netease: null,
				qqmusic: null,
			},
			bindings: {},

			setAccount: (platform, account) => {
				persistPlatformSecret(platform, account).catch(() => {})
				set((state) => ({
					accounts: {
						...state.accounts,
						[platform]: account,
					},
				}))
			},

			updateAccountProfile: (platform, profile) => {
				set((state) => {
					const existing = state.accounts[platform]
					if (!existing) return state
					return {
						accounts: {
							...state.accounts,
							[platform]: {
								...existing,
								nickname: profile.nickname || existing.nickname,
								avatarUrl: profile.avatarUrl || existing.avatarUrl,
								updatedAt: Date.now(),
							},
						},
					}
				})
			},

			hydrateAccountSecrets: async () => {
				const sec = getSecureCredentialStorage()
				if (!sec) return
				const platforms: ExternalMusicPlatform[] = ['netease', 'qqmusic']
				const updates: Partial<Record<ExternalMusicPlatform, ExternalAccountInfo>> = {}
				const currentAccounts = useExternalMusicStore.getState().accounts

				for (const platform of platforms) {
					const existing = currentAccounts[platform]
					if (!existing) continue

					if (existing.cookie) {
						// 旧版明文遗留：迁入加密凭据库，随后重写一次脱敏快照以清除 SQLite 明文
						await persistPlatformSecret(platform, existing)
						continue
					}

					try {
						const raw = await sec.getSecret(getSecretKey(platform))
						if (!raw) continue
						const parsed = JSON.parse(raw) as ExternalAccountSecretPayload
						if (parsed.cookie) {
							updates[platform] = {
								...existing,
								cookie: parsed.cookie,
								gTk: parsed.gTk ?? existing.gTk,
							}
						}
					} catch {}
				}

				if (Object.keys(updates).length > 0) {
					// 直接更新内存账号 Cookie（partialize 会自动脱敏，绝不写回明文）
					set((state) => ({
						accounts: {
							...state.accounts,
							...updates,
						},
					}))
				}
			},

			logoutPlatform: (platform) => {
				const sec = getSecureCredentialStorage()
				sec?.deleteSecret(getSecretKey(platform)).catch(() => {})
				set((state) => ({
					accounts: {
						...state.accounts,
						[platform]: null,
					},
					playlists: {
						...state.playlists,
						[platform]: [],
					},
					lastSyncedAt: {
						...state.lastSyncedAt,
						[platform]: null,
					},
					// 刻意保留 useExternalBindingsStore 中的绑定记录，重新登录或换号后自动恢复
				}))
			},

			setPlaylists: (platform, incoming) => {
				set((state) => {
					const prevMap = new Map(
						state.playlists[platform].map((pl) => [pl.id, pl]),
					)
					const merged = incoming.map((pl) => {
						const prev = prevMap.get(pl.id)
						return {
							...pl,
							tracks: pl.tracks ?? prev?.tracks,
							tracksUpdatedAt: pl.tracksUpdatedAt ?? prev?.tracksUpdatedAt,
						}
					})
					return {
						playlists: {
							...state.playlists,
							[platform]: merged,
						},
						lastSyncedAt: {
							...state.lastSyncedAt,
							[platform]: Date.now(),
						},
					}
				})
			},

			setPlaylistTracks: (platform, playlistId, tracks) => {
				set((state) => ({
					playlists: {
						...state.playlists,
						[platform]: state.playlists[platform].map((pl) =>
							pl.id === playlistId
								? {
										...pl,
										tracks,
										trackCount: tracks.length,
										tracksUpdatedAt: Date.now(),
									}
								: pl,
						),
					},
				}))
			},

			// 委托给独立轻量 Store，绝不触发本 Store 中大体积 playlists 的序列化写库
			setBinding: (sourceKey, binding) => {
				useExternalBindingsStore.getState().setBinding(sourceKey, binding)
			},

			removeBinding: (sourceKey) => {
				useExternalBindingsStore.getState().removeBinding(sourceKey)
			},

			markBindingInvalid: (sourceKey, reason) => {
				useExternalBindingsStore.getState().markBindingInvalid(sourceKey, reason)
			},

			getBinding: (sourceKey) => {
				return useExternalBindingsStore.getState().getBinding(sourceKey)
			},
		}),
		{
			name: 'bbplayer-external-music-storage',
			storage: createJSONStorage(() => getDefaultStateStorage()),
			partialize: (state) => {
				const hasSecureStore = Boolean(getSecureCredentialStorage())
				return {
					accounts: hasSecureStore
						? {
								netease: stripAccountSecret(state.accounts.netease),
								qqmusic: stripAccountSecret(state.accounts.qqmusic),
							}
						: state.accounts,
					playlists: state.playlists,
					lastSyncedAt: state.lastSyncedAt,
				}
			},
			merge: (persistedState: any, currentState) => {
				const legacyBindings = persistedState?.bindings as
					| Record<string, ExternalTrackBiliBinding>
					| undefined
				if (legacyBindings && typeof legacyBindings === 'object') {
					const entries = Object.entries(legacyBindings)
					if (entries.length > 0) {
						const existing = useExternalBindingsStore.getState().bindings
						const toMigrate = entries.filter(([key]) => !existing[key])
						if (toMigrate.length > 0) {
							useExternalBindingsStore.getState().setBindingsBatch(toMigrate)
						}
					}
				}
				return {
					...currentState,
					accounts: persistedState?.accounts ?? currentState.accounts,
					playlists: persistedState?.playlists ?? currentState.playlists,
					lastSyncedAt: persistedState?.lastSyncedAt ?? currentState.lastSyncedAt,
				}
			},
			onRehydrateStorage: () => (state) => {
				if (!state) return
				const sec = getSecureCredentialStorage()
				if (!sec) return

				const hadPlaintextSecret = Boolean(
					state.accounts.netease?.cookie || state.accounts.qqmusic?.cookie,
				)
				state
					.hydrateAccountSecrets()
					.then(() => {
						if (hadPlaintextSecret) {
							// 触发一次脱敏重写以清除旧版 SQLite 明文 Cookie
							useExternalMusicStore.setState((prev) => ({
								lastSyncedAt: { ...prev.lastSyncedAt },
							}))
						}
					})
					.catch(() => {})
			},
		},
	),
)
