import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react'
import {
	Cloud,
	RefreshCw,
	LogIn,
	LogOut,
	Play,
	ArrowLeft,
	Search,
	Link2,
	CheckCircle2,
	Download,
	FolderPlus,
	Loader2,
	AlertCircle,
	AlertTriangle,
	Music2,
	Disc3,
	SlidersHorizontal,
	Sparkles,
	Square,
} from 'lucide-react'
import {
	bilibiliApi,
	buildBilibiliTrackFromExternal,
	neteaseAuthApi,
	parseDurationString,
	qqMusicAuthApi,
	selectBestMatchVideo,
	stripHtmlTags,
	useExternalBindingsStore,
	useExternalMusicStore,
	useQueueStore,
	type BilibiliTrack,
	type ExternalAccountInfo,
	type ExternalMusicPlatform,
	type ExternalPlaylistSummary,
	type ExternalTrackBiliBinding,
	type ExternalTrackItem,
	type Track,
} from '@bbplayer/shared-core'
import { playTrackWithProxy } from '../../audio/playTrackHelper'
import { desktopAudioEngine } from '../../audio/DesktopAudioEngine'
import { ThirdPartyQrLoginModal } from '../modals/ThirdPartyQrLoginModal'
import { BindExternalTrackModal } from '../modals/BindExternalTrackModal'
import { AddToPlaylistModal } from '../modals/AddToPlaylistModal'
import { VirtualTrackList } from '../common/VirtualTrackList'
import { toThumbnailUrl } from '../../utils/formatters'
import { getExternalSmartBindEnabled } from '../../utils/externalPlaylistSettings'

export interface ExternalPlaylistsViewProps {
	onExportTrack?: (track: Track) => void
	onBatchExport?: (title: string, tracks: Track[]) => void
}

const SMART_BIND_DELAY_MS = 1200

function formatDuration(seconds: number): string {
	if (!seconds || Number.isNaN(seconds)) return '--:--'
	const mins = Math.floor(seconds / 60)
	const secs = Math.floor(seconds % 60)
	return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
}

function formatSyncTime(ts: number | null): string {
	if (!ts) return '尚未同步'
	const d = new Date(ts)
	const hh = d.getHours().toString().padStart(2, '0')
	const mm = d.getMinutes().toString().padStart(2, '0')
	return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`
}

function normalizeCoverHttps(raw?: string): string | undefined {
	if (!raw) return undefined
	if (raw.startsWith('//')) return `https:${raw}`
	if (raw.startsWith('http://')) return `https://${raw.slice(7)}`
	return raw
}

export const ExternalPlaylistsView: React.FC<ExternalPlaylistsViewProps> = ({
	onExportTrack,
	onBatchExport,
}) => {
	const accounts = useExternalMusicStore((s) => s.accounts)
	const playlistsByPlatform = useExternalMusicStore((s) => s.playlists)
	const lastSyncedAt = useExternalMusicStore((s) => s.lastSyncedAt)
	const updateAccountProfile = useExternalMusicStore((s) => s.updateAccountProfile)
	const logoutPlatform = useExternalMusicStore((s) => s.logoutPlatform)
	const setPlaylists = useExternalMusicStore((s) => s.setPlaylists)
	const setPlaylistTracks = useExternalMusicStore((s) => s.setPlaylistTracks)

	// 直接订阅独立的轻量绑定 Store，避免高频修改绑定时触发歌单大对象重渲染与序列化
	const bindings = useExternalBindingsStore((s) => s.bindings)
	const setBinding = useExternalBindingsStore((s) => s.setBinding)

	const { setQueue, queue, currentIndex } = useQueueStore()

	const [activePlatform, setActivePlatform] = useState<ExternalMusicPlatform>('netease')
	const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null)
	const [loginModalOpen, setLoginModalOpen] = useState(false)

	const [syncingPlaylists, setSyncingPlaylists] = useState(false)
	const [loadingTracks, setLoadingTracks] = useState(false)
	const [errorMsg, setErrorMsg] = useState<string | null>(null)
	const [authExpired, setAuthExpired] = useState(false)

	const [searchKeyword, setSearchKeyword] = useState('')
	const [bindFilter, setBindFilter] = useState<'all' | 'bound' | 'unbound'>('all')

	// 设置项控制：是否展示「一键智能预绑定」（默认关闭）
	const [smartBindEnabled, setSmartBindEnabled] = useState<boolean>(() =>
		getExternalSmartBindEnabled(),
	)
	const [smartBindState, setSmartBindState] = useState<{
		running: boolean
		processed: number
		total: number
		matched: number
		skipped: number
		currentTitle: string
	} | null>(null)
	const smartBindAbortRef = useRef<AbortController | null>(null)

	useEffect(() => {
		const handleToggleEvent = (e: Event) => {
			const detail = (e as CustomEvent<{ enabled?: boolean }>).detail
			setSmartBindEnabled(detail?.enabled ?? getExternalSmartBindEnabled())
		}
		window.addEventListener('bbplayer:external-smart-bind-change', handleToggleEvent)
		return () => {
			window.removeEventListener('bbplayer:external-smart-bind-change', handleToggleEvent)
			smartBindAbortRef.current?.abort()
		}
	}, [])

	// 绑定 / 修改目标歌曲弹窗状态
	const [bindModalState, setBindModalState] = useState<{
		track: ExternalTrackItem
		autoPlay: boolean
	} | null>(null)
	const [addToPlaylistTrack, setAddToPlaylistTrack] = useState<Track | null>(null)

	const currentAccount = accounts[activePlatform]
	const currentPlaylists = playlistsByPlatform[activePlatform]
	const selectedPlaylist: ExternalPlaylistSummary | null = useMemo(
		() => currentPlaylists.find((p) => p.id === selectedPlaylistId) || null,
		[currentPlaylists, selectedPlaylistId],
	)

	const activePlayingSourceKey = useMemo(() => {
		const live =
			desktopAudioEngine.getCurrentTrack() ||
			(currentIndex >= 0 && currentIndex < queue.length ? queue[currentIndex] : null)
		if (live && live.source === 'bilibili') {
			return (live as BilibiliTrack).bilibiliMetadata.externalSourceKey || null
		}
		return null
	}, [queue, currentIndex])

	const stopSmartBind = useCallback(() => {
		smartBindAbortRef.current?.abort()
		smartBindAbortRef.current = null
	}, [])

	const refreshPlaylistsForPlatform = useCallback(
		async (platform: ExternalMusicPlatform, accountOverride?: ExternalAccountInfo) => {
			const acc = accountOverride || useExternalMusicStore.getState().accounts[platform]
			if (!acc) return
			setSyncingPlaylists(true)
			setErrorMsg(null)
			setAuthExpired(false)
			try {
				if (platform === 'netease') {
					const res = await neteaseAuthApi.getUserPlaylists(acc.uid, acc.cookie)
					if (res.isErr()) {
						if (res.error.message.includes('AUTH_EXPIRED')) {
							setAuthExpired(true)
						}
						setErrorMsg(res.error.message.replace(/^AUTH_EXPIRED:\s*/, ''))
						return
					}
					setPlaylists('netease', res.value)
				} else {
					const res = await qqMusicAuthApi.getUserPlaylists(acc)
					if (res.isErr()) {
						if (res.error.message.includes('AUTH_EXPIRED')) {
							setAuthExpired(true)
						}
						setErrorMsg(res.error.message.replace(/^AUTH_EXPIRED:\s*/, ''))
						return
					}
					if (res.value.profileUpdate) {
						updateAccountProfile('qqmusic', res.value.profileUpdate)
					}
					setPlaylists('qqmusic', res.value.playlists)
				}
			} finally {
				setSyncingPlaylists(false)
			}
		},
		[setPlaylists, updateAccountProfile],
	)

	const refreshSinglePlaylistTracks = useCallback(
		async (platform: ExternalMusicPlatform, playlistId: string) => {
			const acc = useExternalMusicStore.getState().accounts[platform]
			if (!acc) return
			setLoadingTracks(true)
			setErrorMsg(null)
			setAuthExpired(false)
			try {
				const res =
					platform === 'netease'
						? await neteaseAuthApi.getPlaylistTracks(playlistId, acc.cookie)
						: await qqMusicAuthApi.getPlaylistTracks(playlistId, acc)
				if (res.isErr()) {
					if (res.error.message.includes('AUTH_EXPIRED')) {
						setAuthExpired(true)
					}
					setErrorMsg(res.error.message.replace(/^AUTH_EXPIRED:\s*/, ''))
					return
				}
				setPlaylistTracks(platform, playlistId, res.value)
			} finally {
				setLoadingTracks(false)
			}
		},
		[setPlaylistTracks],
	)

	const handleSwitchPlatform = (platform: ExternalMusicPlatform) => {
		stopSmartBind()
		setSmartBindState(null)
		setActivePlatform(platform)
		setSelectedPlaylistId(null)
		setSearchKeyword('')
		setBindFilter('all')
		setErrorMsg(null)
		setAuthExpired(false)
	}

	const handleOpenPlaylist = (pl: ExternalPlaylistSummary) => {
		stopSmartBind()
		setSmartBindState(null)
		setSelectedPlaylistId(pl.id)
		setSearchKeyword('')
		setBindFilter('all')
		setErrorMsg(null)
		if (!pl.tracks || pl.tracks.length === 0) {
			refreshSinglePlaylistTracks(activePlatform, pl.id)
		}
	}

	const playBoundExternalItem = useCallback(
		async (
			clickedItem: ExternalTrackItem,
			overrideBinding?: ExternalTrackBiliBinding,
		) => {
			const latestBindings = useExternalBindingsStore.getState().bindings
			const targetBinding = overrideBinding || latestBindings[clickedItem.sourceKey]
			if (!targetBinding) return

			const listSource = selectedPlaylist?.tracks || [clickedItem]
			const boundQueue: BilibiliTrack[] = []
			let startIdx = 0

			for (const item of listSource) {
				const b =
					item.sourceKey === clickedItem.sourceKey
						? targetBinding
						: latestBindings[item.sourceKey]
				if (!b) continue
				if (item.sourceKey === clickedItem.sourceKey) {
					startIdx = boundQueue.length
				}
				boundQueue.push(buildBilibiliTrackFromExternal(item, b))
			}

			if (boundQueue.length === 0) {
				const single = buildBilibiliTrackFromExternal(clickedItem, targetBinding)
				setQueue([single], 0)
				await playTrackWithProxy(single, true)
				return
			}

			setQueue(boundQueue, startIdx)
			await playTrackWithProxy(boundQueue[startIdx]!, true)
		},
		[selectedPlaylist, setQueue],
	)

	const handleClickTrackRow = (item: ExternalTrackItem) => {
		const existingBinding = bindings[item.sourceKey]
		if (existingBinding && !existingBinding.invalid) {
			// 已记录有效目标歌曲：直接播放，不再弹出搜索
			playBoundExternalItem(item, existingBinding).catch((err) => {
				console.error('播放已绑定外部歌单曲目失败:', err)
			})
		} else {
			// 未绑定或已标记失效：自动填入歌名、歌手发起搜索，选定后记录并立即播放
			setBindModalState({ track: item, autoPlay: true })
		}
	}

	const handlePlayAllBoundInPlaylist = () => {
		if (!selectedPlaylist?.tracks || selectedPlaylist.tracks.length === 0) return
		const boundTracks: BilibiliTrack[] = []
		for (const item of selectedPlaylist.tracks) {
			const b = bindings[item.sourceKey]
			if (b && !b.invalid) {
				boundTracks.push(buildBilibiliTrackFromExternal(item, b))
			}
		}
		if (boundTracks.length === 0) return
		setQueue(boundTracks, 0)
		playTrackWithProxy(boundTracks[0]!, true).catch((err) => {
			console.error('播放全部已绑定曲目失败:', err)
		})
	}

	const handleBatchExportBound = () => {
		if (!selectedPlaylist?.tracks || !onBatchExport) return
		const boundTracks: BilibiliTrack[] = []
		for (const item of selectedPlaylist.tracks) {
			const b = bindings[item.sourceKey]
			if (b && !b.invalid) {
				boundTracks.push(buildBilibiliTrackFromExternal(item, b))
			}
		}
		if (boundTracks.length === 0) return
		onBatchExport(selectedPlaylist.name, boundTracks)
	}

	// 可选的「一键智能预绑定」：复用 shared-core 的 selectBestMatchVideo 打分引擎
	const handleStartSmartBind = useCallback(async () => {
		if (!selectedPlaylist?.tracks || smartBindState?.running) return

		const latestBindings = useExternalBindingsStore.getState().bindings
		const unboundTargets = selectedPlaylist.tracks.filter((item) => {
			const b = latestBindings[item.sourceKey]
			return !b || b.invalid
		})
		if (unboundTargets.length === 0) return

		const controller = new AbortController()
		smartBindAbortRef.current = controller

		let matched = 0
		let skipped = 0
		const total = unboundTargets.length

		setSmartBindState({
			running: true,
			processed: 0,
			total,
			matched: 0,
			skipped: 0,
			currentTitle: unboundTargets[0]?.title || '',
		})

		try {
			for (let i = 0; i < unboundTargets.length; i++) {
				if (controller.signal.aborted) break

				const item = unboundTargets[i]!
				setSmartBindState({
					running: true,
					processed: i,
					total,
					matched,
					skipped,
					currentTitle: item.title,
				})

				const primaryArtist = item.artists?.[0] || item.artist || ''
				const keyword = `${item.title} ${primaryArtist}`.trim()

				let foundBinding = false
				if (keyword) {
					try {
						const searchRes = await bilibiliApi.searchVideos({
							keyword,
							page: 1,
							signal: controller.signal,
						})
						if (controller.signal.aborted) break

						if (searchRes.isOk() && searchRes.value.result?.length > 0) {
							const best = selectBestMatchVideo(searchRes.value.result, {
								title: item.title,
								artists: item.artists?.length ? item.artists : [item.artist],
								album: item.album || '',
								duration: (item.duration || 0) * 1000,
								coverUrl: item.coverUrl || '',
							})

							if (best) {
								const cleanTitle = stripHtmlTags(best.title)
								const durationSec =
									parseDurationString(best.duration) || item.duration || 180
								setBinding(item.sourceKey, {
									sourceKey: item.sourceKey,
									bvid: best.bvid,
									cid: null,
									isMultiPage: false,
									biliTitle: cleanTitle,
									biliAuthor: best.author || '未知UP主',
									biliDuration: durationSec,
									biliCoverUrl: normalizeCoverHttps(best.pic),
									boundAt: Date.now(),
								})
								foundBinding = true
							}
						}
					} catch {}
				}

				if (foundBinding) {
					matched += 1
				} else {
					skipped += 1
				}

				setSmartBindState({
					running: true,
					processed: i + 1,
					total,
					matched,
					skipped,
					currentTitle: item.title,
				})

				if (i + 1 < unboundTargets.length && !controller.signal.aborted) {
					await new Promise<void>((resolve) => {
						const t = setTimeout(resolve, SMART_BIND_DELAY_MS)
						controller.signal.addEventListener(
							'abort',
							() => {
								clearTimeout(t)
								resolve()
							},
							{ once: true },
						)
					})
				}
			}
		} finally {
			if (smartBindAbortRef.current === controller) {
				smartBindAbortRef.current = null
			}
			setSmartBindState((prev) =>
				prev ? { ...prev, running: false } : null,
			)
		}
	}, [selectedPlaylist, smartBindState?.running, setBinding])

	const { createdPlaylists, subscribedPlaylists } = useMemo(() => {
		const created: ExternalPlaylistSummary[] = []
		const subscribed: ExternalPlaylistSummary[] = []
		for (const pl of currentPlaylists) {
			if (pl.isSubscribed) {
				subscribed.push(pl)
			} else {
				created.push(pl)
			}
		}
		return { createdPlaylists: created, subscribedPlaylists: subscribed }
	}, [currentPlaylists])

	const detailTracks = useMemo(
		() => selectedPlaylist?.tracks ?? [],
		[selectedPlaylist],
	)
	const detailBoundCount = useMemo(
		() => detailTracks.filter((t) => Boolean(bindings[t.sourceKey] && !bindings[t.sourceKey]?.invalid)).length,
		[detailTracks, bindings],
	)
	const detailUnboundCount = useMemo(
		() => Math.max(0, detailTracks.length - detailBoundCount),
		[detailTracks.length, detailBoundCount],
	)

	const filteredDetailTracks = useMemo(() => {
		const kw = searchKeyword.trim().toLowerCase()
		return detailTracks.filter((item) => {
			const b = bindings[item.sourceKey]
			const isBound = Boolean(b && !b.invalid)
			if (bindFilter === 'bound' && !isBound) return false
			if (bindFilter === 'unbound' && isBound) return false
			if (!kw) return true
			return (
				item.title.toLowerCase().includes(kw) ||
				item.artist.toLowerCase().includes(kw) ||
				(item.album || '').toLowerCase().includes(kw)
			)
		})
	}, [detailTracks, bindings, bindFilter, searchKeyword])

	const platformDisplayName = activePlatform === 'netease' ? '网易云音乐' : 'QQ 音乐'

	return (
		<div className="space-y-5 w-full pb-12 select-none animate-in fade-in duration-200">
			{/* Top Header & Platform Switcher */}
			<div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
				<div className="flex items-center gap-2.5">
					<div className="w-8 h-8 rounded-xl bg-primary/15 border border-primary/25 flex items-center justify-center text-primary">
						<Cloud className="w-4 h-4" />
					</div>
					<div>
						<h2 className="text-lg font-bold text-foreground">外部歌单</h2>
						<p className="text-[11px] text-muted-foreground">
							扫码同步网易云音乐 / QQ 音乐歌单，首次点播搜索绑定 B 站目标音源后即可直连播放
						</p>
					</div>
				</div>

				{/* Platform Tabs */}
				<div className="flex items-center gap-1.5 p-1 rounded-xl bg-white/[0.04] border border-white/10">
					<button
						type="button"
						onClick={() => handleSwitchPlatform('netease')}
						className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
							activePlatform === 'netease'
								? 'bg-rose-500/20 text-rose-300 border border-rose-500/35 shadow-sm'
								: 'text-muted-foreground hover:text-foreground border border-transparent'
						}`}
					>
						<span
							className={`w-2 h-2 rounded-full ${
								accounts.netease ? 'bg-rose-400' : 'bg-white/25'
							}`}
						/>
						<span>网易云音乐</span>
						{playlistsByPlatform.netease.length > 0 && (
							<span className="text-[10px] font-mono opacity-75">
								({playlistsByPlatform.netease.length})
							</span>
						)}
					</button>

					<button
						type="button"
						onClick={() => handleSwitchPlatform('qqmusic')}
						className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
							activePlatform === 'qqmusic'
								? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 shadow-sm'
								: 'text-muted-foreground hover:text-foreground border border-transparent'
						}`}
					>
						<span
							className={`w-2 h-2 rounded-full ${
								accounts.qqmusic ? 'bg-emerald-400' : 'bg-white/25'
							}`}
						/>
						<span>QQ 音乐</span>
						{playlistsByPlatform.qqmusic.length > 0 && (
							<span className="text-[10px] font-mono opacity-75">
								({playlistsByPlatform.qqmusic.length})
							</span>
						)}
					</button>
				</div>
			</div>

			{/* Account Bar */}
			{currentAccount ? (
				<div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-white/[0.03] border border-white/10">
					<div className="flex items-center gap-3 min-w-0">
						{currentAccount.avatarUrl ? (
							<img
								src={toThumbnailUrl(currentAccount.avatarUrl, 100)}
								alt=""
								loading="lazy"
								decoding="async"
								referrerPolicy="no-referrer"
								className="w-10 h-10 rounded-full object-cover border border-white/15 shrink-0"
							/>
						) : (
							<div className="w-10 h-10 rounded-full bg-white/10 flex items-center justify-center text-muted-foreground shrink-0">
								<Music2 className="w-5 h-5" />
							</div>
						)}
						<div className="min-w-0">
							<div className="flex items-center gap-2">
								<span className="text-xs font-bold text-foreground truncate">
									{currentAccount.nickname}
								</span>
								<span className="text-[10px] px-1.5 py-0.5 rounded bg-white/10 text-muted-foreground font-mono">
									{platformDisplayName} · UID {currentAccount.uid}
								</span>
							</div>
							<p className="text-[11px] text-muted-foreground mt-0.5">
								共 {currentPlaylists.length} 个歌单 · 上次刷新：{formatSyncTime(lastSyncedAt[activePlatform])}
							</p>
						</div>
					</div>

					<div className="flex items-center gap-2 shrink-0">
						<button
							type="button"
							onClick={() => refreshPlaylistsForPlatform(activePlatform)}
							disabled={syncingPlaylists}
							className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#00AEEC]/15 hover:bg-[#00AEEC]/25 border border-[#00AEEC]/30 text-[#00AEEC] text-xs font-semibold transition-colors disabled:opacity-50"
						>
							<RefreshCw
								className={`w-3.5 h-3.5 ${syncingPlaylists ? 'animate-spin' : ''}`}
							/>
							<span>{syncingPlaylists ? '刷新中...' : '刷新歌单'}</span>
						</button>
						<button
							type="button"
							onClick={() => setLoginModalOpen(true)}
							className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-muted-foreground hover:text-foreground transition-colors"
						>
							<LogIn className="w-3.5 h-3.5" />
							<span>重新扫码</span>
						</button>
						<button
							type="button"
							onClick={() => {
								stopSmartBind()
								setSmartBindState(null)
								setSelectedPlaylistId(null)
								logoutPlatform(activePlatform)
							}}
							title="退出登录（本地已绑定的 B 站音源记录会自动保留）"
							className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-rose-500/15 border border-white/10 hover:border-rose-500/30 text-xs text-muted-foreground hover:text-rose-300 transition-colors"
						>
							<LogOut className="w-3.5 h-3.5" />
							<span>退出</span>
						</button>
					</div>
				</div>
			) : (
				<div className="rounded-2xl bg-white/[0.03] border border-white/10 p-10 flex flex-col items-center justify-center text-center space-y-4">
					<div
						className={`w-14 h-14 rounded-2xl flex items-center justify-center border ${
							activePlatform === 'netease'
								? 'bg-rose-500/15 border-rose-500/30 text-rose-400'
								: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
						}`}
					>
						<Cloud className="w-7 h-7" />
					</div>
					<div className="space-y-1 max-w-md">
						<h3 className="text-sm font-bold text-foreground">
							扫码登录 {platformDisplayName}
						</h3>
						<p className="text-xs text-muted-foreground leading-relaxed">
							登录后将同步你账号下的「我喜欢」、自建歌单与收藏歌单。点击任意曲目可自动检索并绑定 B 站目标音源，绑定后再次点击即可直接播放且随时可改绑。
						</p>
					</div>
					<button
						type="button"
						onClick={() => setLoginModalOpen(true)}
						className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary hover:bg-primary/90 text-white text-xs font-semibold shadow-lg transition-all active:scale-95"
					>
						<LogIn className="w-4 h-4" />
						<span>立即扫码登录 {platformDisplayName}</span>
					</button>
				</div>
			)}

			{/* Error / Auth Expired Notice */}
			{errorMsg && (
				<div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-300">
					<div className="flex items-center gap-2 min-w-0">
						<AlertCircle className="w-4 h-4 shrink-0" />
						<span className="truncate">{errorMsg}</span>
					</div>
					{authExpired && (
						<button
							type="button"
							onClick={() => setLoginModalOpen(true)}
							className="px-3 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-semibold text-[11px] shrink-0"
						>
							重新扫码登录
						</button>
					)}
				</div>
			)}

			{/* Main Content: Playlist Overview vs Playlist Detail */}
			{currentAccount && !selectedPlaylist && (
				<div className="space-y-6">
					{syncingPlaylists && currentPlaylists.length === 0 ? (
						<div className="py-16 flex flex-col items-center justify-center gap-3 text-muted-foreground">
							<Loader2 className="w-6 h-6 animate-spin text-primary" />
							<span className="text-xs">正在同步 {platformDisplayName} 歌单...</span>
						</div>
					) : currentPlaylists.length === 0 ? (
						<div className="py-14 text-center text-xs text-muted-foreground space-y-2">
							<p>暂无已同步的歌单，点击右上角「刷新歌单」立即拉取</p>
						</div>
					) : (
						<>
							{createdPlaylists.length > 0 && (
								<div className="space-y-3">
									<h3 className="text-xs font-semibold text-foreground/85 px-1">
										我创建与喜欢的歌单 ({createdPlaylists.length})
									</h3>
									<div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
										{createdPlaylists.map((pl) => {
											const cachedBound = pl.tracks
												? pl.tracks.filter((t) => Boolean(bindings[t.sourceKey] && !bindings[t.sourceKey]?.invalid)).length
												: null
											return (
												<button
													key={pl.id}
													type="button"
													onClick={() => handleOpenPlaylist(pl)}
													className="group text-left rounded-2xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/5 hover:border-white/15 p-2.5 transition-all space-y-2"
												>
													<div className="aspect-square w-full rounded-xl overflow-hidden bg-black/40 relative">
														{pl.coverUrl ? (
															<img
																src={toThumbnailUrl(pl.coverUrl, 240)}
																alt=""
																loading="lazy"
																decoding="async"
																referrerPolicy="no-referrer"
																className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
															/>
														) : (
															<div className="w-full h-full flex items-center justify-center text-muted-foreground/40">
																<Disc3 className="w-10 h-10" />
															</div>
														)}
														<span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-black/70 text-[10px] font-mono text-white/90">
															{pl.trackCount} 首
														</span>
													</div>
													<div className="space-y-0.5">
														<p
															className="text-xs font-semibold text-foreground group-hover:text-primary truncate"
															title={pl.name}
														>
															{pl.name}
														</p>
														<p className="text-[10px] text-muted-foreground truncate">
															{cachedBound !== null
																? `已关联 ${cachedBound}/${pl.tracks!.length} 首`
																: pl.creatorName || platformDisplayName}
														</p>
													</div>
												</button>
											)
										})}
									</div>
								</div>
							)}

							{subscribedPlaylists.length > 0 && (
								<div className="space-y-3">
									<h3 className="text-xs font-semibold text-foreground/85 px-1">
										收藏的歌单 ({subscribedPlaylists.length})
									</h3>
									<div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
										{subscribedPlaylists.map((pl) => {
											const cachedBound = pl.tracks
												? pl.tracks.filter((t) => Boolean(bindings[t.sourceKey] && !bindings[t.sourceKey]?.invalid)).length
												: null
											return (
												<button
													key={pl.id}
													type="button"
													onClick={() => handleOpenPlaylist(pl)}
													className="group text-left rounded-2xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/5 hover:border-white/15 p-2.5 transition-all space-y-2"
												>
													<div className="aspect-square w-full rounded-xl overflow-hidden bg-black/40 relative">
														{pl.coverUrl ? (
															<img
																src={toThumbnailUrl(pl.coverUrl, 240)}
																alt=""
																loading="lazy"
																decoding="async"
																referrerPolicy="no-referrer"
																className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
															/>
														) : (
															<div className="w-full h-full flex items-center justify-center text-muted-foreground/40">
																<Disc3 className="w-10 h-10" />
															</div>
														)}
														<span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-black/70 text-[10px] font-mono text-white/90">
															{pl.trackCount} 首
														</span>
													</div>
													<div className="space-y-0.5">
														<p
															className="text-xs font-semibold text-foreground group-hover:text-primary truncate"
															title={pl.name}
														>
															{pl.name}
														</p>
														<p className="text-[10px] text-muted-foreground truncate">
															{cachedBound !== null
																? `已关联 ${cachedBound}/${pl.tracks!.length} 首`
																: pl.creatorName || '收藏歌单'}
														</p>
													</div>
												</button>
											)
										})}
									</div>
								</div>
							)}
						</>
					)}
				</div>
			)}

			{/* Playlist Detail Track List */}
			{currentAccount && selectedPlaylist && (
				<div className="space-y-4">
					<div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-2xl bg-white/[0.03] border border-white/10">
						<div className="flex items-center gap-3.5 min-w-0">
							<button
								type="button"
								onClick={() => {
									stopSmartBind()
									setSmartBindState(null)
									setSelectedPlaylistId(null)
								}}
								className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-muted-foreground hover:text-foreground transition-colors shrink-0"
								title="返回歌单列表"
							>
								<ArrowLeft className="w-4 h-4" />
							</button>
							<div className="w-14 h-14 rounded-xl overflow-hidden bg-black/40 shrink-0">
								{selectedPlaylist.coverUrl ? (
									<img
										src={toThumbnailUrl(selectedPlaylist.coverUrl, 160)}
										alt=""
										loading="lazy"
										decoding="async"
										referrerPolicy="no-referrer"
										className="w-full h-full object-cover"
									/>
								) : (
									<div className="w-full h-full flex items-center justify-center text-muted-foreground/40">
										<Disc3 className="w-7 h-7" />
									</div>
								)}
							</div>
							<div className="min-w-0 space-y-1">
								<h3 className="text-sm font-bold text-foreground truncate">
									{selectedPlaylist.name}
								</h3>
								<div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
									<span>{selectedPlaylist.creatorName || platformDisplayName}</span>
									<span>·</span>
									<span>共 {detailTracks.length || selectedPlaylist.trackCount} 首</span>
									<span>·</span>
									<span className="text-emerald-400 font-medium">
										已关联 B 站音源 {detailBoundCount} 首
									</span>
								</div>
							</div>
						</div>

						<div className="flex flex-wrap items-center gap-2 shrink-0">
							<button
								type="button"
								onClick={handlePlayAllBoundInPlaylist}
								disabled={detailBoundCount === 0}
								className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-primary hover:bg-primary/90 disabled:opacity-40 text-white text-xs font-semibold transition-colors"
								title="按序播放本歌单内所有已绑定 B 站音源的歌曲"
							>
								<Play className="w-3.5 h-3.5 fill-current" />
								<span>播放已关联 ({detailBoundCount})</span>
							</button>

							{/* 设置页开启「一键智能预绑定」后展示 */}
							{smartBindEnabled &&
								(smartBindState?.running ? (
									<button
										type="button"
										onClick={stopSmartBind}
										className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/35 text-rose-300 text-xs font-semibold transition-colors"
										title="立即停止当前批量智能预绑定任务"
									>
										<Square className="w-3 h-3 fill-current" />
										<span>停止预绑定</span>
									</button>
								) : (
									<button
										type="button"
										onClick={handleStartSmartBind}
										disabled={detailUnboundCount === 0 || loadingTracks}
										className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-40 border border-sky-500/30 text-sky-300 text-xs font-semibold transition-colors"
										title="复用内置多维打分引擎自动为未关联曲目匹配 B 站音源，完成后仍可逐首手动改绑"
									>
										<Sparkles className="w-3.5 h-3.5" />
										<span>一键智能预绑定 ({detailUnboundCount})</span>
									</button>
								))}

							{onBatchExport && (
								<button
									type="button"
									onClick={handleBatchExportBound}
									disabled={detailBoundCount === 0}
									className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 disabled:opacity-40 border border-white/10 text-xs text-foreground transition-colors"
									title="批量导出已关联 B 站音源的曲目"
								>
									<Download className="w-3.5 h-3.5" />
									<span>批量导出</span>
								</button>
							)}
							<button
								type="button"
								onClick={() =>
									refreshSinglePlaylistTracks(activePlatform, selectedPlaylist.id)
								}
								disabled={loadingTracks}
								className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-foreground transition-colors disabled:opacity-50"
								title="从远端重新拉取最新曲目列表（已绑定音源不会丢失）"
							>
								<RefreshCw
									className={`w-3.5 h-3.5 ${loadingTracks ? 'animate-spin' : ''}`}
								/>
								<span>{loadingTracks ? '刷新中...' : '刷新曲目'}</span>
							</button>
						</div>
					</div>

					{/* Smart Bind Progress Banner */}
					{smartBindState && (
						<div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/25 space-y-2 text-xs">
							<div className="flex items-center justify-between gap-2">
								<div className="flex items-center gap-2 min-w-0">
									{smartBindState.running ? (
										<Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400 shrink-0" />
									) : (
										<CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
									)}
									<span className="font-semibold text-foreground truncate">
										{smartBindState.running
											? `正在智能匹配：${smartBindState.currentTitle}`
											: '智能预绑定任务已结束'}
									</span>
								</div>
								<div className="flex items-center gap-3 text-[11px] font-mono text-muted-foreground shrink-0">
									<span>
										进度 {smartBindState.processed}/{smartBindState.total}
									</span>
									<span className="text-emerald-400">
										成功 {smartBindState.matched}
									</span>
									<span>跳过 {smartBindState.skipped}</span>
									{!smartBindState.running && (
										<button
											type="button"
											onClick={() => setSmartBindState(null)}
											className="text-muted-foreground hover:text-foreground underline"
										>
											关闭
										</button>
									)}
								</div>
							</div>
							<div className="w-full h-1.5 rounded-full bg-black/30 overflow-hidden">
								<div
									className="h-full bg-sky-400 rounded-full transition-all duration-300"
									style={{
										width: `${
											smartBindState.total > 0
												? Math.min(
														100,
														(smartBindState.processed / smartBindState.total) * 100,
													)
												: 0
										}%`,
									}}
								/>
							</div>
						</div>
					)}

					{/* Filter Bar */}
					<div className="flex flex-wrap items-center justify-between gap-3">
						<div className="relative flex-1 min-w-[200px] max-w-sm">
							<Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
							<input
								type="text"
								value={searchKeyword}
								onChange={(e) => setSearchKeyword(e.target.value)}
								placeholder="在当前歌单内搜索歌名、歌手或专辑..."
								className="w-full h-8 pl-9 pr-3 text-xs rounded-xl bg-white/5 border border-white/10 focus:border-primary/50 text-foreground outline-none transition-colors select-text"
							/>
						</div>

						<div className="flex items-center gap-1 text-[11px]">
							<SlidersHorizontal className="w-3.5 h-3.5 text-muted-foreground mr-1" />
							{(
								[
									{ id: 'all', label: `全部 (${detailTracks.length})` },
									{ id: 'bound', label: `已关联 (${detailBoundCount})` },
									{
										id: 'unbound',
										label: `待关联 (${detailUnboundCount})`,
									},
								] as const
							).map((f) => (
								<button
									key={f.id}
									type="button"
									onClick={() => setBindFilter(f.id)}
									className={`px-2.5 py-1 rounded-lg border transition-colors ${
										bindFilter === f.id
											? 'bg-primary/20 border-primary/40 text-primary font-semibold'
											: 'bg-white/[0.03] border-white/5 text-muted-foreground hover:text-foreground'
									}`}
								>
									{f.label}
								</button>
							))}
						</div>
					</div>

					{/* Track Rows (Virtualized for 1000+ songs) */}
					{loadingTracks && detailTracks.length === 0 ? (
						<div className="py-16 flex flex-col items-center justify-center gap-3 text-muted-foreground">
							<Loader2 className="w-6 h-6 animate-spin text-primary" />
							<span className="text-xs">正在加载歌单曲目...</span>
						</div>
					) : filteredDetailTracks.length === 0 ? (
						<div className="py-14 text-center text-xs text-muted-foreground">
							当前筛选条件下没有曲目
						</div>
					) : (
						<div className="rounded-2xl bg-white/[0.02] border border-white/5 overflow-hidden">
							<VirtualTrackList
								items={filteredDetailTracks}
								estimateSize={56}
								getItemKey={(item) => item.sourceKey}
								rowClassName="border-b border-white/[0.04] last:border-b-0"
								renderItem={(item, idx) => {
									const binding = bindings[item.sourceKey]
									const isInvalidBinding = Boolean(binding?.invalid)
									const isActivePlaying = activePlayingSourceKey === item.sourceKey
									return (
										<div
											onClick={() => handleClickTrackRow(item)}
											className={`group flex items-center gap-3 px-3.5 py-2.5 cursor-pointer transition-colors ${
												isActivePlaying
													? 'bg-primary/10'
													: 'hover:bg-white/[0.04]'
											}`}
										>
											<span className="w-7 text-center text-[11px] font-mono text-muted-foreground shrink-0">
												{idx + 1}
											</span>

											<div className="w-9 h-9 rounded-lg overflow-hidden bg-black/40 shrink-0">
												{item.coverUrl ? (
													<img
														src={toThumbnailUrl(item.coverUrl, 120)}
														alt=""
														loading="lazy"
														decoding="async"
														referrerPolicy="no-referrer"
														className="w-full h-full object-cover"
													/>
												) : (
													<div className="w-full h-full flex items-center justify-center text-muted-foreground/40">
														<Music2 className="w-4 h-4" />
													</div>
												)}
											</div>

											<div className="flex-1 min-w-0">
												<p
													className={`text-xs font-semibold truncate ${
														isActivePlaying
															? 'text-primary'
															: isInvalidBinding
																? 'text-amber-300/90'
																: 'text-foreground group-hover:text-primary'
													}`}
													title={item.title}
												>
													{item.title}
												</p>
												<p className="text-[11px] text-muted-foreground truncate">
													{item.artist}
													{item.album ? ` · ${item.album}` : ''}
												</p>
											</div>

											{/* Binding status badge */}
											<div className="hidden md:flex items-center shrink-0 max-w-[240px]">
												{binding && isInvalidBinding ? (
													<span
														title={
															binding.invalidReason ||
															'原绑定 B 站稿件已失效，点击重新选择音源'
														}
														className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/35 text-[10px] text-amber-300 truncate max-w-full"
													>
														<AlertTriangle className="w-3 h-3 shrink-0" />
														<span className="truncate">音源已失效 · 点击重绑</span>
													</span>
												) : binding ? (
													<span
														title={`已关联目标歌曲：${binding.biliTitle} (${binding.bvid})`}
														className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-[10px] text-emerald-300 truncate max-w-full"
													>
														<CheckCircle2 className="w-3 h-3 shrink-0" />
														<span className="truncate">
															{binding.bvid}
															{binding.pageIndex ? ` P${binding.pageIndex}` : ''}
														</span>
													</span>
												) : (
													<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.04] border border-white/10 text-[10px] text-muted-foreground">
														<Search className="w-2.5 h-2.5" />
														<span>点击搜索绑定</span>
													</span>
												)}
											</div>

											<span className="w-11 text-right text-[11px] font-mono text-muted-foreground/80 shrink-0">
												{formatDuration(binding?.biliDuration || item.duration)}
											</span>

											{/* Actions */}
											<div className="flex items-center gap-1 shrink-0">
												<button
													type="button"
													onClick={(e) => {
														e.stopPropagation()
														setBindModalState({
															track: item,
															autoPlay: !binding || isInvalidBinding,
														})
													}}
													title={
														isInvalidBinding
															? '原音源已失效，重新绑定 B 站目标歌曲'
															: binding
																? '修改目标 B 站歌曲'
																: '搜索并绑定目标歌曲'
													}
													className={`p-1.5 rounded-lg transition-colors ${
														isInvalidBinding
															? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
															: 'bg-white/[0.04] hover:bg-[#00AEEC]/20 text-muted-foreground hover:text-[#00AEEC]'
													}`}
												>
													<Link2 className="w-3.5 h-3.5" />
												</button>

												{binding && !isInvalidBinding && (
													<>
														<button
															type="button"
															onClick={(e) => {
																e.stopPropagation()
																setAddToPlaylistTrack(
																	buildBilibiliTrackFromExternal(item, binding),
																)
															}}
															title="收藏到本地歌单"
															className="p-1.5 rounded-lg hover:bg-white/10 text-muted-foreground hover:text-primary transition-colors"
														>
															<FolderPlus className="w-3.5 h-3.5" />
														</button>
														{onExportTrack && (
															<button
																type="button"
																onClick={(e) => {
																	e.stopPropagation()
																	onExportTrack(
																		buildBilibiliTrackFromExternal(item, binding),
																	)
																}}
																title="导出音频"
																className="p-1.5 rounded-lg hover:bg-white/10 text-muted-foreground hover:text-foreground transition-colors"
															>
																<Download className="w-3.5 h-3.5" />
															</button>
														)}
													</>
												)}
											</div>
										</div>
									)
								}}
							/>
						</div>
					)}
				</div>
			)}

			{/* QR Login Modal */}
			<ThirdPartyQrLoginModal
				isOpen={loginModalOpen}
				platform={activePlatform}
				onClose={() => setLoginModalOpen(false)}
				onLoginSuccess={(acc) => {
					setSelectedPlaylistId(null)
					refreshPlaylistsForPlatform(acc.platform, acc)
				}}
			/>

			{/* Bind / Change Target Track Modal */}
			<BindExternalTrackModal
				isOpen={bindModalState !== null}
				track={bindModalState?.track || null}
				currentBinding={
					bindModalState ? bindings[bindModalState.track.sourceKey] || null : null
				}
				autoPlayOnBind={bindModalState?.autoPlay ?? true}
				onClose={() => setBindModalState(null)}
				onBound={(newBinding) => {
					if (!bindModalState) return
					const shouldPlay =
						bindModalState.autoPlay ||
						activePlayingSourceKey === bindModalState.track.sourceKey
					if (shouldPlay) {
						playBoundExternalItem(bindModalState.track, newBinding).catch((err) => {
							console.error('绑定后自动播放失败:', err)
						})
					}
				}}
			/>

			{/* Add Bound Track to Local Playlist Modal */}
			<AddToPlaylistModal
				isOpen={addToPlaylistTrack !== null}
				track={addToPlaylistTrack}
				onClose={() => setAddToPlaylistTrack(null)}
			/>
		</div>
	)
}
