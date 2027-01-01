import {
	stripHtmlTags,
	formatDuration,
	formatCoverUrl,
} from '@bbplayer/shared-core'

export { stripHtmlTags, formatDuration, formatCoverUrl }

export function hexToRgbTriple(hex: string): string {
	let c = hex.replace('#', '')
	if (c.length === 3) {
		c = c
			.split('')
			.map((x) => x + x)
			.join('')
	}
	const num = parseInt(c, 16)
	if (Number.isNaN(num)) return '0 174 236'
	const r = (num >> 16) & 255
	const g = (num >> 8) & 255
	const b = num & 255
	return `${r} ${g} ${b}`
}

export function getFileExtension(path?: string): string {
	if (!path) return 'LOCAL'
	const ext = path.split('.').pop()?.toUpperCase()
	return ext && ext.length <= 5 ? ext : 'LOCAL'
}

/**
 * 为大列表曲目封面生成合适尺寸的缩略图 URL，减少带宽占用与内存解码压力。
 */
export function toThumbnailUrl(
	rawUrl?: string | null,
	size = 120,
): string | undefined {
	if (!rawUrl) return undefined
	const trimmed = rawUrl.trim()
	if (!trimmed) return undefined
	if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
		return trimmed
	}

	let url = trimmed
	if (url.startsWith('//')) {
		url = `https:${url}`
	} else if (url.startsWith('http://')) {
		url = `https://${url.slice(7)}`
	}

	try {
		const parsed = new URL(url)
		const host = parsed.hostname.toLowerCase()

		// B 站图片 CDN：追加 @Nw_Nh_1c.webp 裁剪参数（跳过已裁剪和 gif）
		if (
			(host === 'hdslb.com' || host.endsWith('.hdslb.com')) &&
			!parsed.pathname.includes('@') &&
			!parsed.pathname.toLowerCase().endsWith('.gif')
		) {
			parsed.pathname = `${parsed.pathname}@${size}w_${size}h_1c.webp`
			return parsed.toString()
		}

		// 网易云图片 CDN：追加 ?param=NyN
		if (
			(host === 'music.126.net' || host.endsWith('.music.126.net')) &&
			!parsed.searchParams.has('param')
		) {
			parsed.searchParams.set('param', `${size}y${size}`)
			return parsed.toString()
		}

		// QQ 音乐封面：缩略图场景优先使用 150x150 规格
		if (
			host.endsWith('.gtimg.cn') &&
			size <= 150 &&
			parsed.pathname.includes('T002R300x300M000')
		) {
			parsed.pathname = parsed.pathname.replace(
				'T002R300x300M000',
				'T002R150x150M000',
			)
			return parsed.toString()
		}
	} catch {
		return url
	}

	return url
}
