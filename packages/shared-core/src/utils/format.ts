import { decode } from 'he'

/**
 * 去除 HTML 标签并完整解码 HTML 字符实体（如 &amp;、&#39;、&quot;）
 */
export function stripHtmlTags(raw?: string | null): string {
	if (!raw) return ''
	const withoutTags = raw.replace(/<[^>]+>/g, '')
	return decode(withoutTags).trim()
}

/**
 * 统一格式化时长为 MM:SS（或 HH:MM:SS）
 */
export function formatDuration(seconds?: number | string | null): string {
	if (seconds === undefined || seconds === null) return '00:00'
	if (typeof seconds === 'string' && seconds.includes(':')) {
		return seconds
	}
	const num = typeof seconds === 'string' ? Number(seconds) : seconds
	if (!num || !Number.isFinite(num) || num <= 0) return '00:00'

	const totalSec = Math.floor(num)
	const hours = Math.floor(totalSec / 3600)
	const mins = Math.floor((totalSec % 3600) / 60)
	const secs = totalSec % 60
	if (hours > 0) {
		return `${hours}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
	}
	return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`
}

/**
 * 规范化封面 URL，补全协议头并统一升级为 HTTPS
 */
export function formatCoverUrl(url?: string | null): string {
	if (!url) return 'https://i0.hdslb.com/bfs/archive/placeholder.jpg'
	const trimmed = url.trim()
	if (!trimmed) return 'https://i0.hdslb.com/bfs/archive/placeholder.jpg'
	if (trimmed.startsWith('//')) return `https:${trimmed}`
	if (trimmed.startsWith('http://')) return `https://${trimmed.slice(7)}`
	return trimmed
}
