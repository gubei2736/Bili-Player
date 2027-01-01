import React, { useState, useEffect, useRef, useCallback } from 'react'
import {
	Music,
	Play,
	TrendingUp,
	Sparkles,
	CheckCircle2,
	Download,
	FolderOpen,
} from 'lucide-react'
import { desktopDir } from '@tauri-apps/api/path'
import { MainLayout } from './components/layout/MainLayout'
import type { SearchMode } from './components/layout/TitleBar'
import type { NavTab } from './components/layout/Sidebar'
import { LoginModal } from './components/modals/LoginModal'
import { PlaylistImportModal } from './components/modals/PlaylistImportModal'
import { CreatePlaylistModal } from './components/modals/CreatePlaylistModal'
import { ExportTrackModal } from './components/modals/ExportTrackModal'
import { BatchExportModal } from './components/modals/BatchExportModal'
import { ImmersiveLyricsView } from './components/player/ImmersiveLyricsView'
import {
	lyricService,
	getStoredLyricOffset,
	getAutoMatchLyricsEnabled,
	getStoredCustomLyric,
} from './services/lyricService'
import { SkinStoreView, applyFontColorToDom } from './components/views/SkinStoreView'
import { getWallpaperFromDb } from './utils/wallpaperStorage'
import { HistoryHeatmapView } from './components/views/HistoryHeatmapView'
import { SearchView } from './components/views/SearchView'
import { FavoritesView } from './components/views/FavoritesView'
import { ExternalPlaylistsView } from './components/views/ExternalPlaylistsView'
import { CollectionsView } from './components/views/CollectionsView'
import { LibraryView } from './components/views/LibraryView'
import { LocalMusicView } from './components/views/LocalMusicView'
import { SettingsView } from './components/views/SettingsView'
import { initDesktopDatabase } from './db/desktopDb'
import { loginQrService } from './services/loginQrService'
import { checkLatestGithubRelease } from './services/updateCheckService'
import {
	useQueueStore,
	useCurrentTrack,
	useSkinStore,
	useAuthStore,
	usePlaylistStore,
	useLocalPlaylistStore,
	bilibiliApi,
	type Track,
	type Artist,
} from '@bbplayer/shared-core'
import { desktopAudioEngine } from './audio/DesktopAudioEngine'
import { playTrackWithProxy } from './audio/playTrackHelper'
import { openDebugLogFile, toggleDevTools } from './utils/debugLogger'
import { hexToRgbTriple, stripHtmlTags, formatCoverUrl } from './utils/formatters'
import { useTauriEvent } from './hooks/useTauriEvent'
import { invoke } from '@tauri-apps/api/core'
import { emit } from '@tauri-apps/api/event'

const dummyArtist = (id: number, name: string): Artist => ({
	id,
	name,
	source: 'bilibili',
	createdAt: new Date(),
	updatedAt: new Date(),
})

export const App: React.FC = () => {
	const [loginModalOpen, setLoginModalOpen] = useState(false)
	const [playlistImportOpen, setPlaylistImportOpen] = useState(false)
	const [createPlaylistOpen, setCreatePlaylistOpen] = useState(false)
	const [activeSplContent, setActiveSplContent] = useState<string>('')
	const [isMatchingLyrics, setIsMatchingLyrics] = useState(false)
	const [exportModalTrack, setExportModalTrack] = useState<Track | null>(null)
	const [batchExportData, setBatchExportData] = useState<{ title: string; tracks: Track[] } | null>(null)
	const [fullscreenLyricsOpen, setFullscreenLyricsOpen] = useState(false)
	const [activeTab, setActiveTab] = useState<NavTab>('explore')
	const [searchQuery, setSearchQuery] = useState('')
	const [searchMode, setSearchMode] = useState<SearchMode>('video')
	const [dbReady, setDbReady] = useState(false)
	const [closeAction, setCloseAction] = useState<'tray' | 'exit'>(() => {
		return (
			(localStorage.getItem('bili_player_close_action') as 'tray' | 'exit') ||
			(localStorage.getItem('bbplayer_close_action') as 'tray' | 'exit') ||
			'tray'
		)
	})
	const [debugError, setDebugError] = useState<{ module: string; message: string; error?: string } | null>(null)
	const [invalidTrackNotice, setInvalidTrackNotice] = useState<{
		title: string
		reason: string
		autoSkipped: boolean
		nextTrackTitle?: string
	} | null>(null)
	const [customExportDir, setCustomExportDir] = useState<string>(
		() => localStorage.getItem('bili_player_export_dir') || '',
	)
	const [defaultDesktopPath, setDefaultDesktopPath] = useState<string>('')

	useEffect(() => {
		desktopDir()
			.then((p) => setDefaultDesktopPath(p))
			.catch(() => {})

		const handleExportDirChange = (e: any) => {
			setCustomExportDir(e.detail || localStorage.getItem('bili_player_export_dir') || '')
		}
		const handleOpenExportTrack = (e: any) => {
			if (e?.detail) {
				setExportModalTrack(e.detail as Track)
			}
		}
		const handleOpenBatchExport = (e: any) => {
			if (e?.detail && Array.isArray(e.detail.tracks)) {
				setBatchExportData({
					title: e.detail.title || '视频分 P 合集',
					tracks: e.detail.tracks,
				})
			}
		}
		window.addEventListener('bbplayer:export-dir-change', handleExportDirChange)
		window.addEventListener('bbplayer:open-export-track', handleOpenExportTrack)
		window.addEventListener('bbplayer:open-batch-export', handleOpenBatchExport)
		return () => {
			window.removeEventListener('bbplayer:export-dir-change', handleExportDirChange)
			window.removeEventListener('bbplayer:open-export-track', handleOpenExportTrack)
			window.removeEventListener('bbplayer:open-batch-export', handleOpenBatchExport)
		}
	}, [])

	const handlePickExportDir = async () => {
		try {
			const selected = await invoke<string | null>('pick_export_dir', {
				defaultDir: customExportDir || defaultDesktopPath || undefined,
			})
			if (selected) {
				setCustomExportDir(selected)
				localStorage.setItem('bili_player_export_dir', selected)
				window.dispatchEvent(new CustomEvent('bbplayer:export-dir-change', { detail: selected }))
			}
		} catch (e) {
			console.error('Failed to pick export dir:', e)
		}
	}

	const handleResetExportDir = () => {
		setCustomExportDir('')
		localStorage.removeItem('bili_player_export_dir')
		window.dispatchEvent(new CustomEvent('bbplayer:export-dir-change', { detail: '' }))
	}

	useEffect(() => {
		const handleDebugError = (e: any) => {
			setDebugError(e.detail)
		}
		let noticeTimer: ReturnType<typeof setTimeout> | null = null
		const handleTrackInvalid = (e: Event) => {
			const detail = (
				e as CustomEvent<{
					track?: Track
					reason?: string
					autoSkipped?: boolean
					nextTrackTitle?: string
				}>
			).detail
			if (!detail?.track) return
			setInvalidTrackNotice({
				title: detail.track.title,
				reason: detail.reason || 'B 站原稿件已失效',
				autoSkipped: Boolean(detail.autoSkipped),
				nextTrackTitle: detail.nextTrackTitle,
			})
			if (noticeTimer) clearTimeout(noticeTimer)
			noticeTimer = setTimeout(() => {
				setInvalidTrackNotice(null)
			}, 5000)
		}
		window.addEventListener('bbplayer:debug-error', handleDebugError)
		window.addEventListener('bbplayer:track-invalid', handleTrackInvalid)
		return () => {
			window.removeEventListener('bbplayer:debug-error', handleDebugError)
			window.removeEventListener('bbplayer:track-invalid', handleTrackInvalid)
			if (noticeTimer) clearTimeout(noticeTimer)
		}
	}, [])
	const [featuredTracks, setFeaturedTracks] = useState<Track[]>([
		{
			id: 1,
			uniqueKey: 'bilibili_BV1GJ411x7h7_0',
			title: '【官方 MV】Never Gonna Give You Up - Rick Astley',
			artist: dummyArtist(101, '索尼音乐中国'),
			coverUrl: 'https://i1.hdslb.com/bfs/archive/5242750857121e05146d5d5b13a47a2a6dd36e98.jpg',
			duration: 213,
			source: 'bilibili',
			createdAt: new Date(),
			updatedAt: new Date(),
			bilibiliMetadata: {
				bvid: 'BV1GJ411x7h7',
				cid: 137649199,
				isMultiPage: false,
				videoIsValid: true,
			},
		},
		{
			id: 2,
			uniqueKey: 'bilibili_BV1EYwxePEHJ_0',
			title: '《原神》特别EP - 「幽谷舟咏」',
			artist: dummyArtist(102, '原神'),
			coverUrl: 'https://i2.hdslb.com/bfs/archive/ff495d93efb4fd3921ed5f216601d7455598c074.jpg',
			duration: 134,
			source: 'bilibili',
			createdAt: new Date(),
			updatedAt: new Date(),
			bilibiliMetadata: {
				bvid: 'BV1EYwxePEHJ',
				cid: 27983873703,
				isMultiPage: false,
				videoIsValid: true,
			},
		},
		{
			id: 3,
			uniqueKey: 'bilibili_BV1Sg411w7T9_0',
			title: '【官方MV】宇多田光 - 《One Last Kiss》',
			artist: dummyArtist(103, '宇多田光'),
			coverUrl: 'https://i1.hdslb.com/bfs/archive/0b8cae3ed099b9697d35d184c7fd3cd9c34f119f.jpg',
			duration: 260,
			source: 'bilibili',
			createdAt: new Date(),
			updatedAt: new Date(),
			bilibiliMetadata: {
				bvid: 'BV1Sg411w7T9',
				cid: 464871141,
				isMultiPage: false,
				videoIsValid: true,
			},
		},
		{
			id: 4,
			uniqueKey: 'bilibili_BV1eg411U7h3_0',
			title: '【混沌武士】四季ノ唄 -Jazz Ver.-【Himawari翻唱】',
			artist: dummyArtist(104, '-Himawari-'),
			coverUrl: 'https://i2.hdslb.com/bfs/archive/e4e451d42aebbe1fb0cbe978eb7fa87d528a451a.jpg',
			duration: 170,
			source: 'bilibili',
			createdAt: new Date(),
			updatedAt: new Date(),
			bilibiliMetadata: {
				bvid: 'BV1eg411U7h3',
				cid: 832811547,
				isMultiPage: false,
				videoIsValid: true,
			},
		},
	])

	const { setQueue, next, prev } = useQueueStore()
	const currentTrack = useCurrentTrack()
	const { isLoggedIn, userInfo } = useAuthStore()
	const { syncRemotePlaylists } = usePlaylistStore()

	// Auto sync remote playlists and collections when logged in
	useEffect(() => {
		if (isLoggedIn && userInfo?.mid) {
			syncRemotePlaylists(userInfo.mid).catch((err) => {
				console.warn('Auto sync remote playlists failed:', err)
			})
		}
	}, [isLoggedIn, userInfo?.mid, syncRemotePlaylists])

	// Auto fetch lyrics dynamically for current track (clean previous song lyrics immediately)
	useEffect(() => {
		let cancelled = false
		setActiveSplContent('')
		if (currentTrack) {
			const autoEnabled = getAutoMatchLyricsEnabled()
			const custom = getStoredCustomLyric(currentTrack.uniqueKey)
			if (autoEnabled || custom) {
				setIsMatchingLyrics(true)
			} else {
				setIsMatchingLyrics(false)
			}

			lyricService
				.fetchLyricForTrack(currentTrack)
				.then((res) => {
					if (!cancelled) {
						setActiveSplContent(res?.splContent || '')
						setIsMatchingLyrics(false)
					}
				})
				.catch(() => {
					if (!cancelled) {
						setIsMatchingLyrics(false)
					}
				})
		} else {
			setIsMatchingLyrics(false)
		}
		return () => {
			cancelled = true
		}
	}, [currentTrack?.uniqueKey])

	useEffect(() => {
		const handleAutoMatchChange = (e: any) => {
			const enabled = e.detail?.enabled ?? getAutoMatchLyricsEnabled()
			if (!enabled && !activeSplContent) {
				setIsMatchingLyrics(false)
			}
		}
		window.addEventListener('bbplayer:auto-match-lyrics-change', handleAutoMatchChange)
		return () => {
			window.removeEventListener('bbplayer:auto-match-lyrics-change', handleAutoMatchChange)
		}
	}, [activeSplContent])

	useEffect(() => {
		const handleCustom = (e: any) => {
			if (e.detail?.trackKey === currentTrack?.uniqueKey) {
				setActiveSplContent(e.detail.splContent)
			}
		}
		window.addEventListener('bbplayer:custom-lyric-change', handleCustom)
		return () => {
			window.removeEventListener('bbplayer:custom-lyric-change', handleCustom)
		}
	}, [currentTrack?.uniqueKey])

	// 1. Initialize DB, restore wallpaper, authorize persisted local tracks & sync proxy settings
	useEffect(() => {
		initDesktopDatabase()
			.then(() => setDbReady(true))
			.catch((e) => console.warn('Database initialization note:', e))

		// 将持久化本地音乐路径批量授权给本地流媒体白名单
		try {
			const localPaths: string[] = []
			for (const pl of useLocalPlaylistStore.getState().playlists) {
				for (const t of pl.tracks) {
					const lp = (t as any)?.localMetadata?.localPath
					if (typeof lp === 'string' && lp.trim()) {
						localPaths.push(lp.trim())
					}
				}
			}
			if (localPaths.length > 0) {
				invoke('authorize_local_music_paths', { paths: localPaths }).catch(() => {})
			}
		} catch {}

		// 同步用户持久化的网络代理策略到 Rust 客户端
		try {
			const savedProxy = localStorage.getItem('bbplayer_network_proxy')
			if (savedProxy) {
				const parsed = JSON.parse(savedProxy) as { mode?: string; customUrl?: string }
				if (parsed.mode) {
					invoke('set_network_proxy_config', {
						mode: parsed.mode,
						customUrl: parsed.customUrl || null,
					}).catch(() => {})
				}
			}
		} catch {}

		// 同步用户持久化的自定义 FFmpeg 路径到 Rust 导出模块
		try {
			const savedFfmpegPath = localStorage.getItem('bbplayer_ffmpeg_path')
			if (savedFfmpegPath && savedFfmpegPath.trim()) {
				invoke('set_ffmpeg_path', { path: savedFfmpegPath.trim() }).catch(() => {})
			}
		} catch {}

		// 启动后低频静默检查一次 GitHub Release 更新（带 6 小时本地缓存防频繁请求）
		checkLatestGithubRelease(false).catch(() => {})

		if (!useAuthStore.getState().isLoggedIn) {
			loginQrService.getOrFetch().catch(() => {})
		}

		// 从 IndexedDB 读取并稳定恢复用户自定义图片/视频壁纸，避免 Base64 塞满 localStorage 导致重启丢失
		getWallpaperFromDb()
			.then((record) => {
				if (record && record.url) {
					const skinState = useSkinStore.getState()
					skinState.setCustomBg(
						record.url,
						skinState.customBgOpacity,
						skinState.customBgBlur,
						record.type,
					)
				}
			})
			.catch((e) => console.warn('Restore wallpaper note:', e))
	}, [])

	// 2. Initialize active theme skin colors & font colors
	const customTextColor = useSkinStore((s) => s.customTextColor)
	useEffect(() => {
		applyFontColorToDom(customTextColor)
	}, [customTextColor])

	useEffect(() => {
		const skin = useSkinStore.getState().activeSkinSuit
		const color = skin?.suit_items?.skin?.[0]?.properties?.color
		if (color) {
			const rgb = hexToRgbTriple(color)
			document.documentElement.style.setProperty('--primary-rgb', rgb)
			document.documentElement.style.setProperty('--primary', color)
			document.documentElement.style.setProperty('--bili-theme-primary', color)
			document.documentElement.style.setProperty('--ring', color)
		}
	}, [])

	// 2.1 Fetch online trending music dynamically on mount
	useEffect(() => {
		const loadTracks = async () => {
			try {
				let tracks: Track[] = []
				const popRes = await bilibiliApi.getPopularVideos({ partition: '28' })
				if (popRes.isOk() && popRes.value && popRes.value.length > 0) {
					tracks = popRes.value.slice(0, 12).map((item, idx) => {
						let cover = item.pic || ''
						if (cover.startsWith('//')) cover = 'https:' + cover
						return {
							id: idx + 100,
							uniqueKey: `bilibili_${item.bvid}_0`,
							title: stripHtmlTags(item.title),
							artist: {
								id: item.owner?.mid || idx + 100,
								name: item.owner?.name || '哔哩哔哩音乐人',
								source: 'bilibili',
								createdAt: new Date(),
								updatedAt: new Date(),
							},
							coverUrl: formatCoverUrl(cover),
							duration: item.duration || 240,
							source: 'bilibili',
							createdAt: new Date(),
							updatedAt: new Date(),
							bilibiliMetadata: {
								bvid: item.bvid,
								cid: item.cid || null,
								isMultiPage: Boolean(item.pages && item.pages.length > 1),
								videoIsValid: true,
							},
						}
					})
				} else {
					const res = await bilibiliApi.searchVideos({ keyword: '热门音乐', page: 1 })
					if (res.isOk() && res.value.result && res.value.result.length > 0) {
						tracks = res.value.result.slice(0, 10).map((item, idx) => {
							let cover = item.pic || ''
							if (cover.startsWith('//')) cover = 'https:' + cover
							return {
								id: idx + 100,
								uniqueKey: `bilibili_${item.bvid}_0`,
								title: stripHtmlTags(item.title),
								artist: {
									id: item.mid || idx + 100,
									name: item.author || '哔哩哔哩音乐人',
									source: 'bilibili',
									createdAt: new Date(),
									updatedAt: new Date(),
								},
								coverUrl: formatCoverUrl(cover),
								duration: 240,
								source: 'bilibili',
								createdAt: new Date(),
								updatedAt: new Date(),
								bilibiliMetadata: {
									bvid: item.bvid,
									cid: null,
									isMultiPage: false,
									videoIsValid: true,
								},
							}
						})
					}
				}
				if (tracks.length > 0) {
					setFeaturedTracks(tracks)
				}
			} catch (e) {
				console.warn('Failed to load featured tracks:', e)
			}
		}
		loadTracks()
	}, [])

	// 2.2 Sync saved shortcuts to Rust on startup & auto-migrate Alt+Shift and Left/Right/Up/Down
	useEffect(() => {
		try {
			const saved = localStorage.getItem('bbplayer_shortcuts')
			if (saved) {
				let configs = JSON.parse(saved)
				let upgraded = false
				if (Array.isArray(configs)) {
					configs = configs.map((c: any) => {
						if (typeof c.key === 'string') {
							let newKey = c.key
							if (newKey.includes('Alt+Shift')) {
								newKey = newKey.replace(/Alt\+Shift/g, 'Ctrl+Alt')
								upgraded = true
							}
							if (newKey.includes('Left') && !newKey.includes('ArrowLeft')) {
								newKey = newKey.replace(/\bLeft\b/g, 'ArrowLeft')
								upgraded = true
							}
							if (newKey.includes('Right') && !newKey.includes('ArrowRight')) {
								newKey = newKey.replace(/\bRight\b/g, 'ArrowRight')
								upgraded = true
							}
							if (newKey.includes('Up') && !newKey.includes('ArrowUp')) {
								newKey = newKey.replace(/\bUp\b/g, 'ArrowUp')
								upgraded = true
							}
							if (newKey.includes('Down') && !newKey.includes('ArrowDown')) {
								newKey = newKey.replace(/\bDown\b/g, 'ArrowDown')
								upgraded = true
							}
							return { ...c, key: newKey }
						}
						return c
					})
					if (upgraded) {
						localStorage.setItem('bbplayer_shortcuts', JSON.stringify(configs))
					}
					if (configs.length > 0) {
						invoke('update_shortcuts', { configs }).catch(() => {})
					}
				}
			}
		} catch {}
	}, [])

	const handlePlayTrack = useCallback(
		async (track: Track, index: number) => {
			setQueue(featuredTracks, index)
			try {
				await playTrackWithProxy(track)
			} catch (err) {
				console.error('Failed to play track with proxy:', err)
			}
		},
		[featuredTracks, setQueue],
	)

	const lastHandledSeqRef = useRef<number>(0)
	const currentTrackRef = useRef<Track | null>(currentTrack)
	const activeSplContentRef = useRef<string>(activeSplContent)
	const lyricsVisibleRef = useRef<boolean>(false)
	const miniVisibleRef = useRef<boolean>(false)
	useEffect(() => {
		currentTrackRef.current = currentTrack
		activeSplContentRef.current = activeSplContent
	}, [currentTrack, activeSplContent])

	const broadcastMiniPlayerState = useCallback((force = false) => {
		if (!force && !miniVisibleRef.current) return
		const activeTrack =
			desktopAudioEngine.getCurrentTrack() || currentTrackRef.current
		const q = useQueueStore.getState()
		const miniQueue = q.queue.map((t) => ({
			uniqueKey: t.uniqueKey,
			title: t.title,
			artist: t.artist?.name || '未知歌手',
			duration: t.duration || 0,
			coverUrl: t.coverUrl || '',
		}))
		emit('mini-player-state-sync', {
			title: activeTrack?.title || '',
			artist: activeTrack?.artist?.name || '',
			coverUrl: activeTrack?.coverUrl || '',
			currentTime: desktopAudioEngine.getCurrentTime() || 0,
			duration: desktopAudioEngine.getDuration() || activeTrack?.duration || 0,
			isPlaying: desktopAudioEngine.isPlaying(),
			playMode: q.playMode,
			volume: desktopAudioEngine.getVolume(),
			isMuted: desktopAudioEngine.isMuted(),
			queue: miniQueue,
			currentIndex: q.currentIndex,
		}).catch(() => {})
	}, [])

	const handleGlobalShortcutAction = useCallback(
		(action: string, seq?: number) => {
			if (typeof seq === 'number' && seq > 0) {
				if (seq <= lastHandledSeqRef.current) return
				lastHandledSeqRef.current = seq
			}

			const queueStore = useQueueStore.getState()
			const current = queueStore.getCurrentTrack()

			if (action === 'play_pause') {
				if (desktopAudioEngine.isPlaying()) {
					desktopAudioEngine.pause()
				} else {
					const activeEngineTrack = desktopAudioEngine.getCurrentTrack()
					if (current && (!activeEngineTrack || !desktopAudioEngine.hasLoadedSource())) {
						playTrackWithProxy(current).catch(() => {})
					} else if (!current && queueStore.queue.length > 0) {
						playTrackWithProxy(queueStore.queue[0]!).catch(() => {})
					} else {
						desktopAudioEngine.play().catch(() => {
							if (current) {
								playTrackWithProxy(current).catch(() => {})
							}
						})
					}
				}
			} else if (action === 'prev_track') {
				const prevTrack = queueStore.prev(true)
				if (prevTrack) {
					playTrackWithProxy(prevTrack).catch(() => {})
				}
			} else if (action === 'next_track') {
				const nextTrack = queueStore.next(true)
				if (nextTrack) {
					playTrackWithProxy(nextTrack).catch(() => {})
				}
			}

			setTimeout(() => {
				broadcastMiniPlayerState()
			}, 50)
		},
		[broadcastMiniPlayerState],
	)

	// 3. 类型安全的 Tauri 全局快捷键与跨窗口控制事件监听（按 seq 幂等去重）
	useTauriEvent<string | { action: string; seq?: number }>(
		'global-shortcut-event',
		(payload) => {
			if (typeof payload === 'string') {
				handleGlobalShortcutAction(payload)
			} else if (payload && typeof payload.action === 'string') {
				handleGlobalShortcutAction(payload.action, payload.seq)
			}
		},
	)

	useTauriEvent<string>('navigate-to-tab', (tab) => {
		if (tab) {
			setActiveTab(tab as NavTab)
		}
	})

	useTauriEvent<{
		kind: string
		action?: string | null
		position?: number | null
		index?: number | null
		seq?: number
	}>('player-control', (payload) => {
		if (!payload) return
		if (typeof payload.seq === 'number' && payload.seq > 0) {
			if (payload.seq <= lastHandledSeqRef.current) return
			lastHandledSeqRef.current = payload.seq
		}
		if (payload.kind === 'action' && payload.action) {
			handleGlobalShortcutAction(payload.action)
		} else if (payload.kind === 'seek' && typeof payload.position === 'number' && !Number.isNaN(payload.position)) {
			desktopAudioEngine.seek(payload.position)
			desktopAudioEngine.play().catch(() => {})
			broadcastMiniPlayerState()
		} else if (payload.kind === 'toggle_mute') {
			desktopAudioEngine.setMuted(!desktopAudioEngine.isMuted())
			broadcastMiniPlayerState()
		} else if (payload.kind === 'toggle_mode') {
			const q = useQueueStore.getState()
			const nextMode =
				q.playMode === 'sequential'
					? 'repeat_all'
					: q.playMode === 'repeat_all'
					? 'repeat_one'
					: q.playMode === 'repeat_one'
					? 'shuffle'
					: 'sequential'
			q.setPlayMode(nextMode)
			broadcastMiniPlayerState()
		} else if (payload.kind === 'play_index' && typeof payload.index === 'number') {
			const q = useQueueStore.getState()
			if (payload.index >= 0 && payload.index < q.queue.length) {
				const track = q.queue[payload.index]
				if (track) {
					q.setCurrentIndex(payload.index)
					playTrackWithProxy(track).catch(() => {})
					broadcastMiniPlayerState()
				}
			}
		} else if (payload.kind === 'request_sync') {
			miniVisibleRef.current = true
			broadcastMiniPlayerState(true)
		}
	})

	// 4. In-App Single-Key & Global Shortcuts Handling
	useEffect(() => {
		const matchesShortcut = (e: KeyboardEvent, shortcutStr?: string): boolean => {
			if (!shortcutStr) return false
			const parts = shortcutStr.split('+').map((p) => p.trim())
			const mainKey = parts[parts.length - 1]!.toLowerCase()
			const hasCtrl = parts.some((p) => p.toLowerCase() === 'ctrl' || p.toLowerCase() === 'control')
			const hasAlt = parts.some((p) => p.toLowerCase() === 'alt')
			const hasShift = parts.some((p) => p.toLowerCase() === 'shift')
			const hasMeta = parts.some((p) => ['super', 'meta', 'win'].includes(p.toLowerCase()))

			if (e.ctrlKey !== hasCtrl) return false
			if (e.altKey !== hasAlt) return false
			if (e.shiftKey !== hasShift) return false
			if (e.metaKey !== hasMeta) return false

			const eventKey = e.key.toLowerCase()
			const eventCode = e.code.toLowerCase()

			if (mainKey === 'space' && (eventCode === 'space' || eventKey === ' ')) return true
			if (
				(mainKey === 'left' || mainKey === 'arrowleft') &&
				(eventCode === 'arrowleft' || eventKey === 'arrowleft')
			)
				return true
			if (
				(mainKey === 'right' || mainKey === 'arrowright') &&
				(eventCode === 'arrowright' || eventKey === 'arrowright')
			)
				return true
			if (
				(mainKey === 'up' || mainKey === 'arrowup') &&
				(eventCode === 'arrowup' || eventKey === 'arrowup')
			)
				return true
			if (
				(mainKey === 'down' || mainKey === 'arrowdown') &&
				(eventCode === 'arrowdown' || eventKey === 'arrowdown')
			)
				return true

			return (
				eventKey === mainKey ||
				eventCode === `key${mainKey}` ||
				eventCode === mainKey ||
				eventKey.toUpperCase() === mainKey.toUpperCase()
			)
		}

		const handleLocalKeyDown = (e: KeyboardEvent) => {
			if (
				e.target instanceof HTMLInputElement ||
				e.target instanceof HTMLTextAreaElement ||
				(e.target as HTMLElement)?.isContentEditable
			) {
				return
			}

			// 1. Space 单键独立控制播放/暂停
			if (e.code === 'Space' && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey) {
				e.preventDefault()
				handleGlobalShortcutAction('play_pause')
				return
			}

			let shortcutsConfig = [
				{ id: 'play_pause', key: 'Ctrl+Alt+Space' },
				{ id: 'prev_track', key: 'Ctrl+Alt+ArrowLeft' },
				{ id: 'next_track', key: 'Ctrl+Alt+ArrowRight' },
			]
			try {
				const saved = localStorage.getItem('bbplayer_shortcuts')
				if (saved) shortcutsConfig = JSON.parse(saved)
			} catch {}

			const playPauseKey = shortcutsConfig.find((s) => s.id === 'play_pause')?.key
			const prevKey = shortcutsConfig.find((s) => s.id === 'prev_track')?.key
			const nextKey = shortcutsConfig.find((s) => s.id === 'next_track')?.key

			if (matchesShortcut(e, playPauseKey)) {
				e.preventDefault()
				handleGlobalShortcutAction('play_pause')
			} else if (matchesShortcut(e, prevKey)) {
				e.preventDefault()
				handleGlobalShortcutAction('prev_track')
			} else if (matchesShortcut(e, nextKey)) {
				e.preventDefault()
				handleGlobalShortcutAction('next_track')
			}
		}

		window.addEventListener('keydown', handleLocalKeyDown)
		return () => window.removeEventListener('keydown', handleLocalKeyDown)
	}, [handleGlobalShortcutAction])

	// 5. Throttled IPC Lyrics Synchronization to Desktop Floating Lyrics Window (with Offset & Initial Handshake)
	const broadcastFullLyricsState = useCallback((force = false) => {
		if (!force && !lyricsVisibleRef.current) return
		const activeTrack =
			desktopAudioEngine.getCurrentTrack() || currentTrackRef.current
		if (!activeTrack) return

		const bili =
			activeTrack.source === 'bilibili' ? (activeTrack as any) : null
		const isExternalBound = Boolean(bili?.bilibiliMetadata?.externalSourceKey)
		const displayTitle =
			!isExternalBound &&
			bili?.bilibiliMetadata?.isMultiPage &&
			(bili.bilibiliMetadata.pagePart || bili.bilibiliMetadata.pageIndex)
				? `[P${bili.bilibiliMetadata.pageIndex || 1}] ${
						bili.bilibiliMetadata.pagePart || activeTrack.title
				  }`
				: activeTrack.title

		const offsetSec = getStoredLyricOffset(activeTrack.uniqueKey)
		const now = Date.now()

		emit('lyrics-sync', {
			type: 'TRACK_CHANGE',
			title: displayTitle,
			artist: activeTrack.artist?.name || '未知歌手',
			durationMs: (activeTrack.duration || 0) * 1000,
			splContent: activeSplContentRef.current || undefined,
		}).catch(() => {})

		emit('lyrics-sync', {
			type: 'STATE_SYNC',
			isPlaying: desktopAudioEngine.isPlaying(),
			currentTimeMs: Math.max(
				0,
				(desktopAudioEngine.getCurrentTime() + offsetSec) * 1000,
			),
			timestamp: now,
		}).catch(() => {})
	}, [])

	useTauriEvent<boolean>('lyrics-visibility-change', (visible) => {
		lyricsVisibleRef.current = Boolean(visible)
		if (visible) {
			broadcastFullLyricsState(true)
		}
	})

	useTauriEvent<boolean>('mini-player-visibility-change', (visible) => {
		miniVisibleRef.current = Boolean(visible)
		if (visible) {
			broadcastMiniPlayerState(true)
		}
	})

	useTauriEvent<void>('lyrics-request-initial-sync', () => {
		lyricsVisibleRef.current = true
		broadcastFullLyricsState(true)
	})

	useTauriEvent<void>('mini-player-request-sync', () => {
		miniVisibleRef.current = true
		broadcastMiniPlayerState(true)
	})

	useEffect(() => {
		let lastSentMs = 0
		let lastPlayState = false
		const unsubscribe = desktopAudioEngine.subscribe((event) => {
			const hasVisibleAuxWindow =
				lyricsVisibleRef.current || miniVisibleRef.current
			if (!hasVisibleAuxWindow) {
				lastPlayState = desktopAudioEngine.isPlaying()
				return
			}

			const now = Date.now()
			const isPlaying = desktopAudioEngine.isPlaying()
			if (
				event.type === 'trackchange' ||
				isPlaying !== lastPlayState ||
				now - lastSentMs > 200
			) {
				lastSentMs = now
				lastPlayState = isPlaying
				const activeTrack =
					desktopAudioEngine.getCurrentTrack() || currentTrackRef.current

				if (lyricsVisibleRef.current) {
					const offsetSec = activeTrack
						? getStoredLyricOffset(activeTrack.uniqueKey)
						: 0
					emit('lyrics-sync', {
						type: 'STATE_SYNC',
						isPlaying,
						currentTimeMs: Math.max(0, (event.currentTime + offsetSec) * 1000),
						timestamp: now,
					}).catch(() => {})
				}

				if (miniVisibleRef.current) {
					emit('mini-player-state-sync', {
						title: activeTrack?.title || '',
						artist: activeTrack?.artist?.name || '',
						coverUrl: activeTrack?.coverUrl || '',
						currentTime: event.currentTime,
						duration: event.duration || activeTrack?.duration || 0,
						isPlaying,
						playMode: useQueueStore.getState().playMode,
						volume: desktopAudioEngine.getVolume(),
						isMuted: desktopAudioEngine.isMuted(),
					}).catch(() => {})

					if (event.type === 'trackchange') {
						broadcastMiniPlayerState()
					}
				}
			}
		})

		// 当用户在设置抽屉中微调了歌词时间偏移量，立即同步给桌面歌词
		const handleOffsetImmediate = () => {
			broadcastFullLyricsState()
		}
		window.addEventListener(
			'bbplayer:lyric-offset-change',
			handleOffsetImmediate,
		)

		return () => {
			unsubscribe()
			window.removeEventListener(
				'bbplayer:lyric-offset-change',
				handleOffsetImmediate,
			)
		}
	}, [broadcastFullLyricsState, broadcastMiniPlayerState])

	// Sync Track Info AND SPL Lyrics content to Desktop Floating Lyrics Window
	useEffect(() => {
		broadcastFullLyricsState()
	}, [currentTrack, activeSplContent, broadcastFullLyricsState])

	const handleSearch = (query: string, mode: SearchMode = searchMode) => {
		if (!query.trim()) return
		setSearchMode(mode)
		setSearchQuery(query)
		setActiveTab('search')
	}

	const handleToggleLyricsWindow = async () => {
		try {
			await invoke('toggle_lyrics_window')
		} catch (err) {
			console.warn('Lyrics window invoke fallback:', err)
		}
	}

	return (
		<>
			<MainLayout
				activeTab={activeTab}
				onSelectTab={setActiveTab}
				onSearch={handleSearch}
				searchMode={searchMode}
				onSearchModeChange={setSearchMode}
				onToggleLyricsWindow={handleToggleLyricsWindow}
				onToggleFullscreenLyrics={() =>
					setFullscreenLyricsOpen(!fullscreenLyricsOpen)
				}
				onOpenLoginModal={() => setLoginModalOpen(true)}
			>
				{(tab) => (
					<div className="h-full flex flex-col space-y-6">
						{tab === 'explore' && (
							<div className="space-y-6">
								{/* Banner Hero */}
								<div className="relative rounded-2xl overflow-hidden bg-gradient-to-r from-pink-500/20 via-sky-500/20 to-indigo-500/20 p-8 border border-white/10 backdrop-blur-md">
									<div className="max-w-xl space-y-2">
										<div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 text-[11px] font-medium text-sky-300">
											<Sparkles className="w-3.5 h-3.5" />
											<span>Tauri v2 跨平台原生架构</span>
										</div>
										<h1 className="text-2xl font-bold tracking-tight text-white">
											让 B 站成为你的全能高保真音乐库
										</h1>
									</div>
								</div>

								{/* Trending / Recommended Tracks */}
								<div className="space-y-3">
									<div className="flex items-center justify-between">
										<h2 className="text-sm font-semibold flex items-center gap-2 text-foreground">
											<TrendingUp className="w-4 h-4 text-sky-400" />
											<span>B站今日精选</span>
										</h2>
										<span className="text-xs text-muted-foreground">
											共 {featuredTracks.length} 首音乐
										</span>
									</div>

									<div className="grid grid-cols-2 md:grid-cols-4 gap-4">
										{featuredTracks.map((track, idx) => (
											<div
												key={track.id}
												className="group relative rounded-xl p-3 bg-white/5 hover:bg-white/10 border border-white/5 hover:border-white/15 transition-all duration-200 cursor-pointer flex flex-col justify-between"
											>
												<div
													className="relative w-full aspect-square rounded-lg overflow-hidden mb-2.5 bg-gradient-to-tr from-sky-950/60 to-purple-950/60 flex items-center justify-center"
													onClick={() => handlePlayTrack(track, idx)}
												>
													<Music className="w-8 h-8 text-white/20 absolute" />
													<img
														src={
															track.coverUrl ||
															'https://i0.hdslb.com/bfs/archive/placeholder.jpg'
														}
														alt={track.title}
														referrerPolicy="no-referrer"
														className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105 relative z-0"
														onError={(e) => {
															;(e.currentTarget as HTMLImageElement).style.opacity = '0'
														}}
													/>
													<div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity z-10">
														<div className="w-10 h-10 rounded-full bg-primary flex items-center justify-center text-white shadow-lg">
															<Play className="w-5 h-5 fill-current ml-0.5" />
														</div>
													</div>
												</div>
												<div className="flex items-center justify-between">
													<div
														className="overflow-hidden flex-1 mr-2"
														onClick={() => handlePlayTrack(track, idx)}
													>
														<p className="text-xs font-semibold truncate text-foreground group-hover:text-primary transition-colors">
															{track.title}
														</p>
														<p className="text-[11px] text-muted-foreground truncate">
															{track.artist?.name || '未知歌手'}
														</p>
													</div>
													<button
														onClick={(e) => {
															e.stopPropagation()
															setExportModalTrack(track)
														}}
														title="导出为 .m4a"
														className="p-1 rounded-md hover:bg-white/10 text-muted-foreground hover:text-foreground transition-colors"
													>
														<Download className="w-3.5 h-3.5" />
													</button>
												</div>
											</div>
										))}
									</div>
								</div>
							</div>
						)}

						{tab === 'search' && (
							<SearchView
								keyword={searchQuery}
								mode={searchMode}
								onModeChange={setSearchMode}
								onExportTrack={setExportModalTrack}
							/>
						)}

						{tab === 'library' && (
							<LibraryView
								onOpenImport={() => setPlaylistImportOpen(true)}
								onOpenCreate={() => setCreatePlaylistOpen(true)}
								onExportTrack={setExportModalTrack}
								onBatchExport={(title, tracks) => setBatchExportData({ title, tracks })}
							/>
						)}

						{tab === 'local' && <LocalMusicView />}

						{tab === 'favorites' && (
							<FavoritesView
								onExportTrack={setExportModalTrack}
								onOpenLoginModal={() => setLoginModalOpen(true)}
								onBatchExport={(title, tracks) => setBatchExportData({ title, tracks })}
							/>
						)}

						{tab === 'external' && (
							<ExternalPlaylistsView
								onExportTrack={setExportModalTrack}
								onBatchExport={(title, tracks) => setBatchExportData({ title, tracks })}
							/>
						)}

						{tab === 'collections' && (
							<CollectionsView
								onExportTrack={setExportModalTrack}
								onOpenLoginModal={() => setLoginModalOpen(true)}
								onBatchExport={(title, tracks) => setBatchExportData({ title, tracks })}
							/>
						)}

						{tab === 'history' && <HistoryHeatmapView />}

						{tab === 'skins' && <SkinStoreView />}

						{tab === 'settings' && (
							<SettingsView
								customExportDir={customExportDir}
								defaultDesktopPath={defaultDesktopPath}
								onPickExportDir={handlePickExportDir}
								onResetExportDir={handleResetExportDir}
								closeAction={closeAction}
								onSetCloseAction={setCloseAction}
							/>
						)}
					</div>
				)}
			</MainLayout>

			{/* Invalid Bilibili Track Auto-Skip Notice Toast */}
			{invalidTrackNotice && (
				<div className="fixed bottom-28 right-6 z-50 max-w-sm bg-amber-950/95 text-amber-100 border border-amber-500/40 rounded-xl px-4 py-3 shadow-2xl backdrop-blur-md animate-in fade-in slide-in-from-bottom-2 text-xs space-y-1">
					<div className="flex items-center justify-between gap-2">
						<span className="font-bold text-amber-300 truncate">
							音源稿件已失效：{invalidTrackNotice.title}
						</span>
						<button
							type="button"
							onClick={() => setInvalidTrackNotice(null)}
							className="text-amber-300/70 hover:text-white shrink-0"
						>
							×
						</button>
					</div>
					<p className="text-[11px] text-amber-100/80 leading-relaxed">
						{invalidTrackNotice.autoSkipped
							? `已自动标记失效并切换至下一首${
									invalidTrackNotice.nextTrackTitle
										? `：${invalidTrackNotice.nextTrackTitle}`
										: ''
								}`
							: '已标记为失效稿件，请在歌单中重新绑定或更换音源'}
					</p>
				</div>
			)}

			{/* Debug Mode Audio Error Notification Toast */}
			{debugError && (
				<div className="fixed top-12 right-6 z-50 max-w-md bg-rose-950/95 text-rose-100 border border-rose-500/40 rounded-xl p-4 shadow-2xl backdrop-blur-md animate-in fade-in slide-in-from-top-4 select-text">
					<div className="flex items-start justify-between gap-3">
						<div className="flex-1 min-w-0">
							<div className="flex items-center gap-2 mb-1.5">
								<span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping shrink-0" />
								<span className="text-xs font-bold text-rose-300">播放异常捕获 [{debugError.module}]</span>
							</div>
							<p className="text-xs leading-relaxed text-rose-100 font-medium">
								{debugError.message}
							</p>
							{debugError.error && (
								<p className="text-[11px] font-mono text-rose-300/80 mt-1.5 p-1.5 bg-black/40 rounded border border-rose-800/30 overflow-x-auto whitespace-pre-wrap break-all">
									{debugError.error}
								</p>
							)}
						</div>
						<button
							onClick={() => setDebugError(null)}
							className="text-rose-400 hover:text-white p-1 rounded-md text-sm shrink-0"
							title="关闭提示"
						>
							✕
						</button>
					</div>
					<div className="flex items-center gap-2 mt-3 pt-2.5 border-t border-rose-800/40">
						<button
							onClick={() => openDebugLogFile()}
							className="px-3 py-1 text-xs bg-rose-600/40 hover:bg-rose-600/70 border border-rose-400/30 rounded-md text-white font-medium transition-colors"
						>
							打开详细日志文件
						</button>
						<button
							onClick={() => toggleDevTools()}
							className="px-3 py-1 text-xs bg-white/10 hover:bg-white/20 border border-white/20 rounded-md text-white transition-colors"
						>
							控制台调试 (F12)
						</button>
					</div>
				</div>
			)}

			<LoginModal
				isOpen={loginModalOpen}
				onClose={() => setLoginModalOpen(false)}
			/>

			<PlaylistImportModal
				isOpen={playlistImportOpen}
				onClose={() => setPlaylistImportOpen(false)}
			/>

			<CreatePlaylistModal
				isOpen={createPlaylistOpen}
				onClose={() => setCreatePlaylistOpen(false)}
				onSuccess={() => {
					if (userInfo?.mid) {
						usePlaylistStore.getState().syncRemotePlaylists(userInfo.mid)
					}
				}}
			/>

			<ExportTrackModal
				isOpen={exportModalTrack !== null}
				onClose={() => setExportModalTrack(null)}
				track={exportModalTrack}
			/>

			<BatchExportModal
				isOpen={batchExportData !== null}
				onClose={() => setBatchExportData(null)}
				title={batchExportData?.title || ''}
				tracks={batchExportData?.tracks || []}
			/>

			<ImmersiveLyricsView
				isOpen={fullscreenLyricsOpen}
				onClose={() => setFullscreenLyricsOpen(false)}
				track={currentTrack}
				splContent={activeSplContent}
				isMatching={isMatchingLyrics}
				onLyricsUpdated={(spl) => setActiveSplContent(spl)}
			/>
		</>
	)
}

export default App