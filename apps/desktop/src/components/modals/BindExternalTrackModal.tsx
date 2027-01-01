import React, { useState, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import {
	X,
	Search,
	Loader2,
	CheckCircle2,
	Play,
	User,
	Clock,
	Layers,
	Link2,
	Unlink,
	ChevronDown,
	ChevronUp,
} from 'lucide-react'
import {
	bilibiliApi,
	buildBilibiliTrackFromExternal,
	useExternalBindingsStore,
	useQueueStore,
	type BilibiliSearchVideo,
	type BilibiliTrack,
	type BilibiliVideoPart,
	type ExternalTrackBiliBinding,
	type ExternalTrackItem,
} from '@bbplayer/shared-core'
import { pageListCache } from '../../audio/playTrackHelper'
import { toThumbnailUrl } from '../../utils/formatters'

export interface BindExternalTrackModalProps {
	isOpen: boolean
	track: ExternalTrackItem | null
	currentBinding?: ExternalTrackBiliBinding | null
	autoPlayOnBind?: boolean
	onClose: () => void
	onBound?: (binding: ExternalTrackBiliBinding, playTrack: BilibiliTrack) => void
	onUnbound?: (sourceKey: string) => void
}

function parseDurationSeconds(durationStr: string): number {
	const parts = String(durationStr || '')
		.split(':')
		.map((p) => parseInt(p, 10))
	if (parts.length === 2) {
		return (parts[0] || 0) * 60 + (parts[1] || 0)
	}
	if (parts.length === 3) {
		return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0)
	}
	return parseInt(durationStr, 10) || 180
}

function formatDuration(seconds: number): string {
	if (!seconds || Number.isNaN(seconds)) return '00:00'
	const mins = Math.floor(seconds / 60)
	const secs = Math.floor(seconds % 60)
	return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
}

function stripHtmlTags(str: string): string {
	return str
		.replace(/<[^>]*>?/gm, '')
		.replace(/&amp;/g, '&')
		.replace(/&lt;/g, '<')
		.replace(/&gt;/g, '>')
		.replace(/&quot;/g, '"')
		.replace(/&#39;/g, "'")
}

function normalizeCover(raw?: string): string | undefined {
	if (!raw) return undefined
	if (raw.startsWith('//')) return `https:${raw}`
	if (raw.startsWith('http://')) return `https://${raw.slice(7)}`
	return raw
}

export const BindExternalTrackModal: React.FC<BindExternalTrackModalProps> = ({
	isOpen,
	track,
	currentBinding,
	autoPlayOnBind = true,
	onClose,
	onBound,
	onUnbound,
}) => {
	const setBinding = useExternalBindingsStore((s) => s.setBinding)
	const removeBinding = useExternalBindingsStore((s) => s.removeBinding)

	const [keyword, setKeyword] = useState('')
	const [results, setResults] = useState<BilibiliSearchVideo[]>([])
	const [loading, setLoading] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const [boundFeedback, setBoundFeedback] = useState<string | null>(null)

	// 展开某条多 P 视频的分 P 选集状态
	const [expandedBvid, setExpandedBvid] = useState<string | null>(null)
	const [partsMap, setPartsMap] = useState<Record<string, BilibiliVideoPart[]>>({})
	const [loadingPartsBvid, setLoadingPartsBvid] = useState<string | null>(null)

	const runSearch = useCallback(async (kw: string) => {
		const trimmed = kw.trim()
		if (!trimmed) return
		setLoading(true)
		setError(null)
		setExpandedBvid(null)
		try {
			const res = await bilibiliApi.searchVideos({ keyword: trimmed, page: 1 })
			if (res.isOk()) {
				setResults(res.value.result || [])
			} else {
				setError(res.error.message || '搜索候选歌曲失败，请重试')
			}
		} catch (err: any) {
			setError(err?.message || '搜索出现网络异常')
		} finally {
			setLoading(false)
		}
	}, [])

	useEffect(() => {
		if (isOpen && track) {
			const primaryArtist = track.artists?.[0] || track.artist || ''
			const initialKw = `${track.title} ${primaryArtist}`.trim()
			setKeyword(initialKw)
			setResults([])
			setError(null)
			setBoundFeedback(null)
			setExpandedBvid(null)
			if (initialKw) {
				runSearch(initialKw)
			}
		}
	}, [isOpen, track, runSearch])

	if (!isOpen || !track) return null

	const toggleExpandParts = async (
		e: React.MouseEvent,
		bvid: string,
	) => {
		e.stopPropagation()
		if (expandedBvid === bvid) {
			setExpandedBvid(null)
			return
		}
		setExpandedBvid(bvid)
		if (partsMap[bvid]) return

		const cached = pageListCache.get(bvid)
		if (cached && cached.length > 0) {
			setPartsMap((prev) => ({
				...prev,
				[bvid]: cached.map((p: any) => ({
					cid: p.cid,
					page: p.page,
					part: p.part || `第${p.page}部分`,
					duration: p.duration,
				})),
			}))
			return
		}

		setLoadingPartsBvid(bvid)
		try {
			const res = await bilibiliApi.getPageList({ bvid })
			if (res.isOk() && res.value.length > 0) {
				pageListCache.set(bvid, res.value)
				setPartsMap((prev) => ({
					...prev,
					[bvid]: res.value.map((p) => ({
						cid: p.cid,
						page: p.page,
						part: p.part || `第${p.page}部分`,
						duration: p.duration,
					})),
				}))
			}
		} finally {
			setLoadingPartsBvid((cur) => (cur === bvid ? null : cur))
		}
	}

	const commitBinding = (
		video: BilibiliSearchVideo,
		part?: BilibiliVideoPart,
		totalParts?: number,
	) => {
		const cleanTitle = stripHtmlTags(video.title)
		const cover = normalizeCover(video.pic)
		const durationSec = part?.duration || parseDurationSeconds(video.duration)

		const binding: ExternalTrackBiliBinding = {
			sourceKey: track.sourceKey,
			bvid: video.bvid,
			cid: part?.cid ?? null,
			pageIndex: part?.page,
			pagePart: part?.part,
			isMultiPage: Boolean(part && (totalParts ?? 0) > 1),
			biliTitle: part?.part ? `[P${part.page}] ${part.part} · ${cleanTitle}` : cleanTitle,
			biliAuthor: video.author || '未知UP主',
			biliDuration: durationSec,
			biliCoverUrl: cover,
			boundAt: Date.now(),
		}

		setBinding(track.sourceKey, binding)
		const builtTrack = buildBilibiliTrackFromExternal(track, binding)

		// 若播放队列中已有同一首外部歌曲，同步热更新队列项
		const queueState = useQueueStore.getState()
		const matchedIdx = queueState.queue.findIndex(
			(q) =>
				q.source === 'bilibili' &&
				(q as BilibiliTrack).bilibiliMetadata.externalSourceKey === track.sourceKey,
		)
		if (matchedIdx !== -1) {
			const nextQueue = [...queueState.queue]
			nextQueue[matchedIdx] = builtTrack
			useQueueStore.setState({ queue: nextQueue })
		}

		setBoundFeedback(binding.biliTitle)
		onBound?.(binding, builtTrack)
		setTimeout(() => {
			onClose()
		}, autoPlayOnBind ? 280 : 500)
	}

	const handleUnbind = () => {
		removeBinding(track.sourceKey)
		onUnbound?.(track.sourceKey)
		onClose()
	}

	return createPortal(
		<div className="fixed inset-0 z-[1005] flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm select-none">
			<div className="w-full max-w-2xl max-h-[86vh] rounded-2xl bg-[#0d121f]/95 border border-white/10 shadow-2xl overflow-hidden flex flex-col p-5 space-y-4">
				{/* Header */}
				<div className="flex items-center justify-between pb-3 border-b border-white/5 flex-shrink-0">
					<div className="flex items-center gap-2.5 min-w-0">
						<div className="w-7 h-7 rounded-lg bg-[#00AEEC]/20 flex items-center justify-center text-[#00AEEC] shrink-0">
							<Link2 className="w-4 h-4" />
						</div>
						<div className="min-w-0">
							<h3 className="text-sm font-bold text-foreground">
								{currentBinding ? '修改目标 B 站音源' : '选择目标 B 站音源并播放'}
							</h3>
							<p className="text-[11px] text-muted-foreground truncate">
								原曲：{track.title} · {track.artist}
								{track.duration > 0 ? ` (${formatDuration(track.duration)})` : ''}
							</p>
						</div>
					</div>
					<button
						type="button"
						onClick={onClose}
						className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-white/10 transition-colors shrink-0"
					>
						<X className="w-4 h-4" />
					</button>
				</div>

				{/* Current binding banner */}
				{currentBinding && (
					<div className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-[11px] flex-shrink-0">
						<div className="min-w-0 flex-1">
							<span className="text-emerald-300 font-semibold">当前已绑定：</span>
							<span className="text-foreground/90 truncate" title={currentBinding.biliTitle}>
								{currentBinding.biliTitle}
							</span>
							<span className="ml-2 font-mono text-[10px] text-emerald-300/80">
								({currentBinding.bvid}
								{currentBinding.pageIndex ? ` · P${currentBinding.pageIndex}` : ''})
							</span>
						</div>
						<button
							type="button"
							onClick={handleUnbind}
							className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/25 text-[11px] shrink-0 transition-colors"
						>
							<Unlink className="w-3 h-3" />
							<span>解除绑定</span>
						</button>
					</div>
				)}

				{/* Search bar */}
				<form
					onSubmit={(e) => {
						e.preventDefault()
						runSearch(keyword)
					}}
					className="flex items-center gap-2 flex-shrink-0"
				>
					<div className="relative flex-1">
						<Search className="w-3.5 h-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
						<input
							type="text"
							value={keyword}
							onChange={(e) => setKeyword(e.target.value)}
							placeholder="输入歌名、歌手或 BV 号搜索 B 站目标音频..."
							className="w-full h-9 pl-9 pr-3 text-xs rounded-xl bg-white/5 border border-white/10 focus:border-[#00AEEC]/60 text-foreground outline-none transition-colors select-text"
						/>
					</div>
					<button
						type="submit"
						disabled={loading || !keyword.trim()}
						className="h-9 px-4 rounded-xl bg-[#00AEEC] hover:bg-[#1dbefa] disabled:opacity-50 text-white text-xs font-semibold transition-colors shrink-0"
					>
						搜索
					</button>
				</form>

				{/* Result list */}
				<div className="flex-1 overflow-y-auto no-scrollbar space-y-2 pr-1 min-h-[220px]">
					{boundFeedback ? (
						<div className="py-16 flex flex-col items-center justify-center gap-2.5 text-emerald-400">
							<CheckCircle2 className="w-10 h-10" />
							<p className="text-xs font-semibold">
								{autoPlayOnBind ? '已记录目标歌曲，即将开始播放' : '已更新目标歌曲绑定'}
							</p>
							<p className="text-[11px] text-muted-foreground max-w-md truncate">
								{boundFeedback}
							</p>
						</div>
					) : loading ? (
						<div className="py-16 flex flex-col items-center justify-center gap-2.5 text-muted-foreground">
							<Loader2 className="w-6 h-6 animate-spin text-[#00AEEC]" />
							<span className="text-xs">正在检索 B 站候选音频...</span>
						</div>
					) : error ? (
						<div className="py-12 text-center text-xs text-rose-400 space-y-2">
							<p>{error}</p>
							<button
								type="button"
								onClick={() => runSearch(keyword)}
								className="px-3 py-1.5 rounded-lg bg-rose-500/20 text-rose-300"
							>
								重试搜索
							</button>
						</div>
					) : results.length === 0 ? (
						<div className="py-14 text-center text-xs text-muted-foreground">
							未找到匹配的 B 站视频，可尝试精简关键词后重新搜索
						</div>
					) : (
						results.map((video) => {
							const cleanTitle = stripHtmlTags(video.title)
							const cover = normalizeCover(video.pic)
							const isCurrent =
								currentBinding?.bvid === video.bvid && !currentBinding.pageIndex
							const isExpanded = expandedBvid === video.bvid
							const parts = partsMap[video.bvid]

							return (
								<div
									key={video.bvid}
									className={`rounded-xl border transition-all overflow-hidden ${
										isCurrent
											? 'bg-emerald-500/10 border-emerald-500/35'
											: 'bg-white/[0.02] border-white/5 hover:border-white/15'
									}`}
								>
									<div
										onClick={() => commitBinding(video)}
										className="group flex items-center gap-3 p-2.5 cursor-pointer hover:bg-white/[0.04] transition-colors"
									>
										<div className="w-20 h-12 rounded-lg overflow-hidden bg-black/40 flex-shrink-0 relative">
											{cover && (
												<img
													src={toThumbnailUrl(cover, 160)}
													alt=""
													loading="lazy"
													decoding="async"
													referrerPolicy="no-referrer"
													className="w-full h-full object-cover"
												/>
											)}
											<span className="absolute bottom-0.5 right-0.5 px-1 py-0.2 rounded bg-black/75 text-[9px] font-mono text-white">
												{video.duration}
											</span>
										</div>

										<div className="flex-1 min-w-0 space-y-1">
											<p
												className="text-xs font-semibold text-foreground group-hover:text-[#00AEEC] truncate transition-colors"
												title={cleanTitle}
											>
												{cleanTitle}
											</p>
											<div className="flex items-center gap-3 text-[11px] text-muted-foreground">
												<span className="inline-flex items-center gap-1 truncate max-w-[160px]">
													<User className="w-3 h-3 shrink-0" />
													<span className="truncate">{video.author}</span>
												</span>
												<span className="font-mono text-[10px] opacity-75">
													{video.bvid}
												</span>
												<span className="inline-flex items-center gap-1 font-mono text-[10px]">
													<Clock className="w-3 h-3" />
													{video.duration}
												</span>
											</div>
										</div>

										<div className="flex items-center gap-1.5 shrink-0">
											<button
												type="button"
												onClick={(e) => toggleExpandParts(e, video.bvid)}
												title="展开查看并选择该视频的指定分 P"
												className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] border transition-colors ${
													isExpanded
														? 'bg-[#00AEEC]/20 border-[#00AEEC]/40 text-[#00AEEC]'
														: 'bg-white/5 hover:bg-white/10 border-white/10 text-muted-foreground hover:text-foreground'
												}`}
											>
												<Layers className="w-3 h-3" />
												<span>分P</span>
												{isExpanded ? (
													<ChevronUp className="w-3 h-3" />
												) : (
													<ChevronDown className="w-3 h-3" />
												)}
											</button>

											<button
												type="button"
												onClick={(e) => {
													e.stopPropagation()
													commitBinding(video)
												}}
												className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#00AEEC]/15 hover:bg-[#00AEEC] text-[#00AEEC] hover:text-white text-[11px] font-semibold transition-colors"
											>
												<Play className="w-3 h-3 fill-current" />
												<span>{autoPlayOnBind ? '绑定并播放' : '选定此曲'}</span>
											</button>
										</div>
									</div>

									{/* Expanded parts picker for multi-part Bilibili videos */}
									{isExpanded && (
										<div className="px-3 pb-2.5 pt-1.5 border-t border-white/5 bg-black/25 space-y-1.5">
											{loadingPartsBvid === video.bvid ? (
												<div className="py-3 flex items-center justify-center gap-2 text-[11px] text-muted-foreground">
													<Loader2 className="w-3.5 h-3.5 animate-spin text-[#00AEEC]" />
													<span>正在加载分 P 选集...</span>
												</div>
											) : !parts || parts.length === 0 ? (
												<p className="py-2 text-center text-[11px] text-muted-foreground">
													未检测到分 P 信息，可直接绑定主视频
												</p>
											) : (
												<div className="max-h-40 overflow-y-auto no-scrollbar space-y-1">
													{parts.map((part) => {
														const isBoundPart =
															currentBinding?.bvid === video.bvid &&
															Number(currentBinding.cid) === Number(part.cid)
														return (
															<button
																key={part.cid || part.page}
																type="button"
																onClick={() =>
																	commitBinding(video, part, parts.length)
																}
																className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg border text-left text-[11px] transition-colors ${
																	isBoundPart
																		? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
																		: 'bg-white/[0.02] border-white/5 hover:bg-[#00AEEC]/15 hover:border-[#00AEEC]/30 text-foreground'
																}`}
															>
																<div className="flex items-center gap-2 min-w-0 flex-1 mr-2">
																	<span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/10 text-[#00AEEC] shrink-0">
																		P{part.page}
																	</span>
																	<span className="truncate" title={part.part}>
																		{part.part}
																	</span>
																</div>
																<span className="text-[10px] font-mono text-muted-foreground shrink-0">
																	{formatDuration(part.duration)}
																</span>
															</button>
														)
													})}
												</div>
											)}
										</div>
									)}
								</div>
							)
						})
					)}
				</div>
			</div>
		</div>,
		document.body,
	)
}
