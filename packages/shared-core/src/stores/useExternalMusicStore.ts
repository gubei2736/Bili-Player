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
import { getDefaultStateStorage } from './storage'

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
			videoIsValid: true,
			mainTrackTitle: binding.biliTitle,
			pageIndex: binding.pageIndex,
			pagePart: binding.pagePart,
			externalSourceKey: item.sourceKey,
		},
	}
}

export interface ExternalMusicState {
	accounts: Record<ExternalMusicPlatform, ExternalAccountInfo | null>
	playlists: Record<ExternalMusicPlatform, ExternalPlaylistSummary[]>
	lastSyncedAt: Record<ExternalMusicPlatform, number | null>
	// 独立于歌单快照的全局音源绑定表：sourceKey ('netease:xxx' | 'qqmusic:xxx') -> B 站目标音源
	bindings: Record<string, ExternalTrackBiliBinding>

	setAccount: (platform: ExternalMusicPlatform, account: ExternalAccountInfo) => void
	updateAccountProfile: (
		platform: ExternalMusicPlatform,
		profile: { nickname?: string; avatarUrl?: string },
	) => void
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
	getBinding: (sourceKey: string) => ExternalTrackBiliBinding | undefined
}

export const useExternalMusicStore = create<ExternalMusicState>()(
	persist(
		(set, get) => ({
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

			logoutPlatform: (platform) => {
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
					// 刻意保留 bindings，重新登录或换号后历史已绑定曲目仍自动恢复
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

			setBinding: (sourceKey, binding) => {
				set((state) => ({
					bindings: {
						...state.bindings,
						[sourceKey]: {
							...binding,
							sourceKey,
							boundAt: binding.boundAt || Date.now(),
						},
					},
				}))
			},

			removeBinding: (sourceKey) => {
				set((state) => {
					if (!state.bindings[sourceKey]) return state
					const nextBindings = { ...state.bindings }
					delete nextBindings[sourceKey]
					return { bindings: nextBindings }
				})
			},

			getBinding: (sourceKey) => {
				return get().bindings[sourceKey]
			},
		}),
		{
			name: 'bbplayer-external-music-storage',
			storage: createJSONStorage(() => getDefaultStateStorage()),
		},
	),
)
