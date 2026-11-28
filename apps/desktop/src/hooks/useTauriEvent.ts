import { useEffect, useRef } from 'react'
import { listen } from '@tauri-apps/api/event'

/**
 * 竞态安全的 Tauri 事件订阅 Hook：
 * 即使在 React.StrictMode 双挂载或异步 listen 尚未解析前卸载组件，也能正确清理监听，杜绝重复回调与内存泄漏。
 */
export function useTauriEvent<T>(
	eventName: string,
	handler: (payload: T) => void,
): void {
	const handlerRef = useRef(handler)
	handlerRef.current = handler

	useEffect(() => {
		let disposed = false
		let unlisten: (() => void) | null = null

		listen<T>(eventName, (event) => {
			if (!disposed) {
				handlerRef.current(event.payload)
			}
		})
			.then((fn) => {
				if (disposed) {
					fn()
				} else {
					unlisten = fn
				}
			})
			.catch(() => {})

		return () => {
			disposed = true
			if (unlisten) {
				unlisten()
				unlisten = null
			}
		}
	}, [eventName])
}
