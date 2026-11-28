import { invoke } from '@tauri-apps/api/core'
import type { Track } from '@bbplayer/shared-core'

export interface ScannedAudioFile {
	path: string
	filename: string
	title: string
	artist: string
	size: number
	extension: string
}

export type LocalScanProgress =
	| { status: 'empty'; dirPath: string }
	| { status: 'scanned'; dirPath: string; tracks: Track[] }

/**
 * 统一的本地音乐扫描服务，负责选择目录、递归扫描、注册本地流权限与转换 Track 结构
 */
export async function pickAndScanLocalTracks(
	onProgress?: (tip: string) => void,
): Promise<LocalScanProgress | null> {
	onProgress?.('正在选择本地音乐文件夹...')
	const dirPath = await invoke<string | null>('pick_local_music_dir')
	if (!dirPath) return null

	onProgress?.(`正在递归扫描目录：${dirPath}...`)
	const files = await invoke<ScannedAudioFile[]>('scan_local_music_dir', { dirPath })
	if (!files || files.length === 0) {
		return { status: 'empty', dirPath }
	}

	const paths = files.map((f) => f.path).filter(Boolean)
	if (paths.length > 0) {
		invoke('authorize_local_music_paths', { paths }).catch(() => {})
	}

	const tracks: Track[] = files.map((f, i) => ({
		id: Date.now() + i,
		uniqueKey: `local_${encodeURIComponent(f.path)}`,
		title: f.title,
		artist: {
			id: 0,
			name: f.artist,
			source: 'local',
			createdAt: new Date(),
			updatedAt: new Date(),
		},
		coverUrl: null,
		source: 'local',
		duration: 0,
		createdAt: new Date(),
		updatedAt: new Date(),
		localMetadata: {
			localPath: f.path,
			fileSize: f.size,
		},
	} as unknown as Track))

	return { status: 'scanned', dirPath, tracks }
}
