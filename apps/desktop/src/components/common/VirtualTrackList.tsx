import React, { useLayoutEffect, useRef, useState } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'

export interface VirtualTrackListProps<T> {
	items: T[]
	estimateSize: number
	getItemKey: (item: T, index: number) => string | number
	renderItem: (item: T, index: number) => React.ReactNode
	/** 超过该条目数量后启用虚拟滚动，默认 60 */
	virtualizeThreshold?: number
	overscan?: number
	className?: string
	rowClassName?: string
}

/**
 * 基于 @tanstack/react-virtual 的视口联动虚拟列表：
 * 自动挂载到 MainLayout 的主滚动容器，确保千首级歌单常驻 DOM 节点维持在 25 个以内，
 * 同时无缝保留页面顶部歌单信息卡片的自然滚动体验。
 */
export function VirtualTrackList<T>({
	items,
	estimateSize,
	getItemKey,
	renderItem,
	virtualizeThreshold = 60,
	overscan = 8,
	className = '',
	rowClassName = '',
}: VirtualTrackListProps<T>) {
	const containerRef = useRef<HTMLDivElement | null>(null)
	const [scrollElement, setScrollElement] = useState<HTMLElement | null>(null)
	const [scrollMargin, setScrollMargin] = useState(0)

	const shouldVirtualize = items.length > virtualizeThreshold

	useLayoutEffect(() => {
		const el = containerRef.current
		if (!el) return

		const scroller = el.closest('[data-main-scroll-container="true"]') as HTMLElement | null
		setScrollElement(scroller)

		const updateMargin = () => {
			if (!el || !scroller) return
			const elRect = el.getBoundingClientRect()
			const scrollerRect = scroller.getBoundingClientRect()
			const nextMargin = Math.max(0, elRect.top - scrollerRect.top + scroller.scrollTop)
			setScrollMargin((prev) => (Math.abs(prev - nextMargin) > 1 ? nextMargin : prev))
		}

		updateMargin()

		if (!scroller || typeof ResizeObserver === 'undefined') return
		const ro = new ResizeObserver(() => {
			updateMargin()
		})
		ro.observe(scroller)
		if (el.parentElement) {
			ro.observe(el.parentElement)
		}
		return () => {
			ro.disconnect()
		}
	}, [shouldVirtualize, items.length])

	// 本项目未启用 React Compiler，且 virtualizer 实例仅在本组件内部消费
	// oxlint-disable-next-line react/incompatible-library
	const virtualizer = useVirtualizer({
		count: shouldVirtualize && scrollElement ? items.length : 0,
		getScrollElement: () => scrollElement,
		estimateSize: () => estimateSize,
		overscan,
		scrollMargin,
		getItemKey: (index) => {
			const item = items[index]
			return item !== undefined ? getItemKey(item, index) : index
		},
	})

	if (!shouldVirtualize || !scrollElement) {
		return (
			<div ref={containerRef} className={className}>
				{items.map((item, idx) => (
					<div key={getItemKey(item, idx)} className={rowClassName}>
						{renderItem(item, idx)}
					</div>
				))}
			</div>
		)
	}

	const virtualItems = virtualizer.getVirtualItems()
	const totalSize = virtualizer.getTotalSize()

	return (
		<div
			ref={containerRef}
			className={className}
			style={{
				height: `${totalSize}px`,
				width: '100%',
				position: 'relative',
			}}
		>
			{virtualItems.map((vItem) => {
				const item = items[vItem.index]
				if (item === undefined) return null
				return (
					<div
						key={vItem.key}
						data-index={vItem.index}
						ref={virtualizer.measureElement}
						className={rowClassName}
						style={{
							position: 'absolute',
							top: 0,
							left: 0,
							width: '100%',
							transform: `translateY(${vItem.start - scrollMargin}px)`,
						}}
					>
						{renderItem(item, vItem.index)}
					</div>
				)
			})}
		</div>
	)
}
