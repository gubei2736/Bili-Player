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
