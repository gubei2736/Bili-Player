import React from 'react'
import { ListMusic, Trash2, X, Globe, AlertTriangle } from 'lucide-react'
import type { BilibiliTrack, Track } from '@bbplayer/shared-core'
import { openExternalUrl } from '../../utils/openUrl'

export interface PlayQueueDrawerProps {
	isOpen: boolean
	queue: Track[]
	currentTrackKey?: string | null
	onClose: () => void
	onClearQueue: () => void
	onSelectTrack: (track: Track, index: number) => void
}

/**
 * 底部播放栏播放队列抽屉组件（独立拆分并以 React.memo 隔离重渲染）
 */
export const PlayQueueDrawer: React.FC<PlayQueueDrawerProps> = React.memo(
	({
		isOpen,
		queue,
		currentTrackKey,
		onClose,
		onClearQueue,
		onSelectTrack,
	}) => {
		if (!isOpen) return null

		return (
			<div
				className="fixed inset-0 z-50 select-none bg-black/40 backdrop-blur-[2px]"
				onClick={onClose}
			>
				<div
					onClick={(e) => e.stopPropagation()}
					className="absolute bottom-28 left-1/2 -translate-x-1/2 w-96 max-h-[380px] rounded-2xl bg-[#0e1424]/95 border border-white/10 shadow-2xl backdrop-blur-2xl flex flex-col p-4 space-y-3 animate-in fade-in slide-in-from-bottom-4 duration-200"
				>
					<div className="flex items-center justify-between pb-2 border-b border-white/10">
						<div className="flex items-center gap-2">
							<ListMusic className="w-4 h-4 text-[#00AEEC]" />
							<span className="text-xs font-bold text-foreground">
								播放队列 ({queue.length})
							</span>
						</div>
						<div className="flex items-center gap-1.5">
							{queue.length > 0 && (
								<button
									onClick={onClearQueue}
									title="清空当前队列"
									className="p-1 rounded-md text-muted-foreground hover:text-rose-400 transition-colors"
								>
									<Trash2 className="w-3.5 h-3.5" />
								</button>
							)}
							<button
								onClick={onClose}
								className="p-1 rounded-md text-muted-foreground hover:text-foreground transition-colors"
							>
								<X className="w-4 h-4" />
							</button>
						</div>
					</div>

					<div className="flex-1 overflow-y-auto no-scrollbar space-y-1 max-h-72">
						{queue.length === 0 ? (
							<div className="py-8 text-center text-xs text-muted-foreground">
								播放队列为空
							</div>
						) : (
							queue.map((track, i) => {
								const isCurrent = track.uniqueKey === currentTrackKey
								const isInvalid =
									track.source === 'bilibili' &&
									(track as BilibiliTrack).bilibiliMetadata.videoIsValid === false
								const bvid =
									track.source === 'bilibili'
										? (track as BilibiliTrack).bilibiliMetadata.bvid
										: undefined
								const pageIndex =
									track.source === 'bilibili'
										? (track as BilibiliTrack).bilibiliMetadata.pageIndex
										: undefined

								return (
									<div
										key={`${track.uniqueKey}_${i}`}
										onClick={() => onSelectTrack(track, i)}
										className={`flex items-center justify-between p-2 rounded-xl text-xs cursor-pointer transition-colors ${
											isCurrent
												? 'bg-[#00AEEC]/15 text-sky-300 font-semibold'
												: isInvalid
													? 'text-amber-300/75 hover:bg-amber-500/10'
													: 'text-muted-foreground hover:text-foreground hover:bg-white/5'
										}`}
									>
										<div className="flex items-center gap-2 truncate max-w-[240px]">
											<span className="text-[10px] opacity-40 font-mono w-4 shrink-0">
												{i + 1}
											</span>
											{isInvalid && (
												<AlertTriangle
													className="w-3 h-3 text-amber-400 shrink-0"
													aria-label="稿件已失效"
												/>
											)}
											<span className="truncate">{track.title}</span>
										</div>
										<div className="flex items-center gap-1.5 shrink-0">
											<span className="text-[10px] opacity-60 truncate max-w-[80px]">
												{track.artist?.name || '未知歌手'}
											</span>
											{bvid && (
												<button
													onClick={(e) => {
														e.stopPropagation()
														const url = `https://www.bilibili.com/video/${bvid}${pageIndex && pageIndex > 1 ? `?p=${pageIndex}` : ''}`
														openExternalUrl(url)
													}}
													title="在浏览器打开 B 站视频原网页"
													className="p-1 rounded hover:bg-white/10 text-muted-foreground hover:text-[#00AEEC] transition-colors"
												>
													<Globe className="w-3 h-3" />
												</button>
											)}
										</div>
									</div>
								)
							})
						)}
					</div>
				</div>
			</div>
		)
	},
)

PlayQueueDrawer.displayName = 'PlayQueueDrawer'
