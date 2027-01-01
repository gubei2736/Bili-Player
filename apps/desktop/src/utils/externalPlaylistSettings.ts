const EXTERNAL_SMART_BIND_KEY = 'bbplayer_external_smart_bind_enabled'

/**
 * 是否开启外部歌单「一键智能预绑定」功能（默认关闭）。
 */
export function getExternalSmartBindEnabled(): boolean {
	try {
		return localStorage.getItem(EXTERNAL_SMART_BIND_KEY) === 'true'
	} catch {
		return false
	}
}

export function setExternalSmartBindEnabled(enabled: boolean): void {
	try {
		localStorage.setItem(EXTERNAL_SMART_BIND_KEY, String(enabled))
		window.dispatchEvent(
			new CustomEvent('bbplayer:external-smart-bind-change', {
				detail: { enabled },
			}),
		)
	} catch {}
}
