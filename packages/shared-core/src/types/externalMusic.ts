export type ExternalMusicPlatform = 'netease' | 'qqmusic'

export interface ExternalAccountInfo {
	platform: ExternalMusicPlatform
	uid: string
	nickname: string
	avatarUrl?: string
	cookie: string
	gTk?: string
	updatedAt: number
}

export interface ExternalTrackItem {
	sourceKey: string // 'netease:<songId>' | 'qqmusic:<songMid>'
	platform: ExternalMusicPlatform
	remoteId: string
	title: string
	artist: string
	artists: string[]
	album?: string
	coverUrl?: string
	duration: number // 秒
}

export interface ExternalPlaylistSummary {
	id: string
	platform: ExternalMusicPlatform
	name: string
	coverUrl?: string
	trackCount: number
	creatorName?: string
	isFavorite?: boolean
	isSubscribed?: boolean
	tracks?: ExternalTrackItem[]
	tracksUpdatedAt?: number
}

export interface ExternalTrackBiliBinding {
	sourceKey: string // 'netease:<songId>' | 'qqmusic:<songMid>'
	bvid: string
	cid: number | null
	pageIndex?: number
	pagePart?: string
	isMultiPage?: boolean
	biliTitle: string
	biliAuthor: string
	biliDuration: number
	biliCoverUrl?: string
	boundAt: number
	invalid?: boolean
	invalidReason?: string
}
