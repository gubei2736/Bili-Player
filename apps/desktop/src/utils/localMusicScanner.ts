import { invoke } from '@tauri-apps/api/core'
import type { LocalTrack, Track } from '@bbplayer/shared-core'

export interface ScannedAudioFile {
	path: string
	filename: string
	title: string
	artist: string
	album?: string | null
	duration: number
	has_cover: boolean
	size: number
	extension: string
}

export type LocalScanProgress =
	| { status: 'empty'; dirPath: string }
	| { status: 'scanned'; dirPath: string; tracks: Track[] }

/**
 * 统一的本地音乐扫描服务，负责选择目录、递归扫描并提取音频内嵌元数据（标题、歌手、专辑、真实时长与封面标记）
 */
export async function pickAndScanLocalTracks(
	onProgress?: (tip: string) => void,
): Promise<LocalScanProgress | null> {
	onProgress?.('正在选择本地音乐文件夹...')
	const dirPath = await invoke<string | null>('pick_local_music_dir')
	if (!dirPath) return null

	onProgress?.(`正在递归扫描目录并读取音频标签：${dirPath}...`)
	const files = await invoke<ScannedAudioFile[]>('scan_local_music_dir', { dirPath })
	if (!files || files.length === 0) {
		return { status: 'empty', dirPath }
	}

	const paths = files.map((f) => f.path).filter(Boolean)
	if (paths.length > 0) {
		invoke('authorize_local_music_paths', { paths }).catch(() => {})
	}

	const now = new Date()
	const tracks: LocalTrack[] = files.map((f, i) => ({
		id: Date.now() + i,
		uniqueKey: `local_${encodeURIComponent(f.path)}`,
		title: f.title,
		artist: {
			id: 0,
			name: f.artist,
			source: 'local',
			createdAt: now,
			updatedAt: now,
		},
		// 封面通过运行时本地代理动态读取，避免重启后因会话 port/token 变更导致持久化封面失效
		coverUrl: null,
		source: 'local',
		duration: f.duration || 0,
		createdAt: now,
		updatedAt: now,
		localMetadata: {
			localPath: f.path,
			fileSize: f.size,
			album: f.album || undefined,
			hasCover: Boolean(f.has_cover),
		},
	}))

	return { status: 'scanned', dirPath, tracks }
}
