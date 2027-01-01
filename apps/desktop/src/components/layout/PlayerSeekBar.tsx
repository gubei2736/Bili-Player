import React, { useEffect, useRef, useState } from 'react'
import { desktopAudioEngine } from '../../audio/DesktopAudioEngine'

export interface PlayerSeekBarProps {
	currentTime: number
	duration: number
	isPlaying: boolean
	isMainVisible: boolean
	primaryColor: string
	onSeek: (fraction: number) => void
	onDraggingChange?: (dragging: boolean) => void
	seekLockUntilRef: React.MutableRefObject<number>
}

function formatTime(secs: number): string {
	if (!isFinite(secs) || secs < 0) return '0:00'
	const m = Math.floor(secs / 60)
	const s = Math.floor(secs % 60)
	return `${m}:${s < 10 ? '0' : ''}${s}`
}

/**
 * 顶部直线精度播放进度条组件：
 * 使用 DOM Ref 直接驱动 60fps 丝滑推进并与主播放栏解耦，降低高频渲染开销。
 */
export const PlayerSeekBar: React.FC<PlayerSeekBarProps> = React.memo(
	({
		currentTime,
		duration,
		isPlaying,
		isMainVisible,
		primaryColor,
		onSeek,
		onDraggingChange,
		seekLockUntilRef,
	}) => {
		const [isDragging, setIsDragging] = useState(false)
		const [dragProgress, setDragProgress] = useState(0)
		const [hoverProgress, setHoverProgress] = useState<number | null>(null)

		const progressBarRef = useRef<HTMLDivElement | null>(null)
		const progressBarFillRef = useRef<HTMLDivElement | null>(null)
		const progressThumbRef = useRef<HTMLDivElement | null>(null)
		const timeTextSpanRef = useRef<HTMLSpanElement | null>(null)
		const lastDisplaySecRef = useRef<number>(-1)

		useEffect(() => {
			if (!isDragging && currentTime === 0) {
				if (timeTextSpanRef.current) timeTextSpanRef.current.textContent = '0:00'
				if (progressBarFillRef.current) progressBarFillRef.current.style.width = '0%'
				if (progressThumbRef.current) progressThumbRef.current.style.left = '0%'
				lastDisplaySecRef.current = 0
			}
		}, [currentTime, isDragging])

		useEffect(() => {
			if (!isPlaying || isDragging || !isMainVisible) {
				if (duration > 0 && isPlaying) {
					const cur = desktopAudioEngine.getCurrentTime()
					const pct = Math.max(0, Math.min(100, (cur / duration) * 100))
					if (progressBarFillRef.current) {
						progressBarFillRef.current.style.width = `${pct}%`
					}
					if (progressThumbRef.current) {
						progressThumbRef.current.style.left = `${pct}%`
					}
					if (timeTextSpanRef.current) {
						timeTextSpanRef.current.textContent = formatTime(cur)
					}
				}
				return
			}

			let animId = 0
			let lastUpdate = 0
			const updateProgress = (now: number) => {
				if (!isDragging) {
					if (now - lastUpdate >= 16) {
						lastUpdate = now
						if (performance.now() > seekLockUntilRef.current) {
							const cur = desktopAudioEngine.getCurrentTime()
							if (duration > 0) {
								const pct = Math.max(0, Math.min(100, (cur / duration) * 100))
								if (progressBarFillRef.current) {
									progressBarFillRef.current.style.width = `${pct}%`
								}
								if (progressThumbRef.current) {
									progressThumbRef.current.style.left = `${pct}%`
								}
							}
							const curSec = Math.floor(cur)
							if (curSec !== lastDisplaySecRef.current) {
								lastDisplaySecRef.current = curSec
								if (timeTextSpanRef.current) {
									timeTextSpanRef.current.textContent = formatTime(cur)
								}
							}
						}
					}
				}
				animId = requestAnimationFrame(updateProgress)
			}

			const cur = desktopAudioEngine.getCurrentTime()
			if (duration > 0) {
				const pct = Math.max(0, Math.min(100, (cur / duration) * 100))
				if (progressBarFillRef.current) {
					progressBarFillRef.current.style.width = `${pct}%`
				}
				if (progressThumbRef.current) {
					progressThumbRef.current.style.left = `${pct}%`
				}
			}
			if (timeTextSpanRef.current) {
				timeTextSpanRef.current.textContent = formatTime(cur)
			}

			animId = requestAnimationFrame(updateProgress)
			return () => {
				if (animId) cancelAnimationFrame(animId)
			}
		}, [isPlaying, isDragging, duration, isMainVisible, seekLockUntilRef])

		const calculateProgressFromPointer = (
			e: React.PointerEvent<HTMLDivElement>,
		) => {
			const bar = progressBarRef.current
			if (!bar) return 0
			const rect = bar.getBoundingClientRect()
			const x = Math.max(0, Math.min(e.clientX - rect.left, rect.width))
			return rect.width > 0 ? x / rect.width : 0
		}

		const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
			e.currentTarget.setPointerCapture(e.pointerId)
			setIsDragging(true)
			onDraggingChange?.(true)
			seekLockUntilRef.current = performance.now() + 350
			const p = calculateProgressFromPointer(e)
			setDragProgress(p)
			if (timeTextSpanRef.current) {
				timeTextSpanRef.current.textContent = formatTime(p * duration)
			}
			if (progressBarFillRef.current) {
				progressBarFillRef.current.style.width = `${p * 100}%`
			}
			if (progressThumbRef.current) {
				progressThumbRef.current.style.left = `${p * 100}%`
			}
		}

		const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
			const p = calculateProgressFromPointer(e)
			setHoverProgress(p)
			if (isDragging) {
				setDragProgress(p)
				seekLockUntilRef.current = performance.now() + 350
				if (timeTextSpanRef.current) {
					timeTextSpanRef.current.textContent = formatTime(p * duration)
				}
				if (progressBarFillRef.current) {
					progressBarFillRef.current.style.width = `${p * 100}%`
				}
				if (progressThumbRef.current) {
					progressThumbRef.current.style.left = `${p * 100}%`
				}
			}
		}

		const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
			if (isDragging) {
				const p = calculateProgressFromPointer(e)
				setIsDragging(false)
				onDraggingChange?.(false)
				seekLockUntilRef.current = performance.now() + 350
				if (timeTextSpanRef.current) {
					timeTextSpanRef.current.textContent = formatTime(p * duration)
				}
				if (progressBarFillRef.current) {
					progressBarFillRef.current.style.width = `${p * 100}%`
				}
				if (progressThumbRef.current) {
					progressThumbRef.current.style.left = `${p * 100}%`
				}
				onSeek(p)
			}
			e.currentTarget.releasePointerCapture(e.pointerId)
		}

		const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0
		const effectiveProgress = isDragging ? dragProgress : progress

		return (
			<div className="w-full flex items-center gap-3 h-5 -mt-0.5">
				<span
					ref={timeTextSpanRef}
					className="text-[11px] font-mono font-bold text-muted-foreground/90 min-w-[36px] text-right select-none"
				>
					{formatTime(isDragging ? dragProgress * duration : currentTime)}
				</span>

				<div
					ref={progressBarRef}
					onPointerDown={handlePointerDown}
					onPointerMove={handlePointerMove}
					onPointerUp={handlePointerUp}
					onPointerLeave={() => setHoverProgress(null)}
					className="relative flex-1 h-3 flex items-center cursor-pointer group/progress"
				>
					{hoverProgress !== null && duration > 0 && (
						<div
							className="absolute -top-7 -translate-x-1/2 px-2 py-0.5 rounded-full bg-[#0d1322]/95 border border-white/20 text-[10px] font-mono font-bold text-white shadow-xl pointer-events-none z-30 flex items-center gap-1 backdrop-blur-md"
							style={{
								left: `${Math.max(2, Math.min(98, hoverProgress * 100))}%`,
							}}
						>
							<span
								className="w-1.5 h-1.5 rounded-full animate-pulse"
								style={{ backgroundColor: primaryColor }}
							/>
							{formatTime(hoverProgress * duration)}
						</div>
					)}

					<div className="w-full h-[3px] group-hover/progress:h-[4px] rounded-full bg-white/10 group-hover/progress:bg-white/15 transition-[height,background-color] duration-150 overflow-hidden relative">
						<div
							ref={progressBarFillRef}
							className="h-full rounded-full"
							style={{
								width: `${Math.max(0, Math.min(100, effectiveProgress * 100))}%`,
								backgroundColor: primaryColor,
							}}
						/>
					</div>

					<div
						ref={progressThumbRef}
						className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-white border border-white/80 pointer-events-none transition-[opacity,transform] duration-150 ${
							isDragging
								? 'opacity-100 scale-125'
								: 'opacity-0 group-hover/progress:opacity-100 group-hover/progress:scale-110'
						}`}
						style={{
							left: `${Math.max(0, Math.min(100, effectiveProgress * 100))}%`,
							boxShadow: `0 0 6px ${primaryColor}, 0 2px 4px rgba(0,0,0,0.5)`,
						}}
					/>
				</div>

				<span className="text-[11px] font-mono font-bold text-muted-foreground/90 min-w-[36px] text-left select-none">
					{formatTime(duration)}
				</span>
			</div>
		)
	},
)

PlayerSeekBar.displayName = 'PlayerSeekBar'
