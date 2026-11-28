const OFFICIAL_CDN_SUFFIXES = [
	'bilivideo.com',
	'bilivideo.cn',
	'hdslb.com',
	'akamaized.net',
] as const

export interface DashAudioTrackLike {
	baseUrl?: string
	base_url?: string
	backupUrl?: string[] | null
	backup_url?: string[] | null
}

/**
 * 判断 B 站音频流 CDN URL 优先级（数值越小越优先）：
 * 0: 官方 UPOS 对象存储主干/云镜像节点（upos-*.bilivideo.com / .cn）
 * 1: 官方标准 CDN 节点（非 mcdn 的 *.bilivideo.com / .cn / .hdslb.com / .akamaized.net）
 * 2: 官方域名下的 MCDN 边缘节点（*.mcdn.bilivideo.com / .cn）
 * 3: 其他第三方边缘 PCDN 节点（如 *.mountaintoys.cn / *.szbdyd.com 等）
 * 99: 非法 URL 或非 HTTP(S) 协议
 */
export function getBilibiliCdnPriority(rawUrl: string): number {
	let parsed: URL
	try {
		parsed = new URL(rawUrl)
	} catch {
		return 99
	}

	if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
		return 99
	}

	const hostname = parsed.hostname.toLowerCase()
	if (!hostname) {
		return 99
	}

	const isBilivideoDomain =
		hostname.endsWith('.bilivideo.com') || hostname.endsWith('.bilivideo.cn')

	if (isBilivideoDomain && hostname.startsWith('upos-')) {
		return 0
	}

	if (isBilivideoDomain && hostname.includes('.mcdn.bilivideo.')) {
		return 2
	}

	const isOfficialCdn = OFFICIAL_CDN_SUFFIXES.some(
		(suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`),
	)
	if (isOfficialCdn) {
		return 1
	}

	return 3
}

/**
 * 合并主地址与备用地址，去重后按 CDN 稳定度与代理白名单兼容性排序，
 * 返回首选主地址及保留的备用地址列表。
 */
export function selectPreferredBilibiliStreamUrls(
	primaryUrl?: string | null,
	backupUrls?: (string | null | undefined)[] | null,
): { url: string; backupUrls: string[] } {
	const rawList = [primaryUrl, ...(backupUrls ?? [])]
	const uniqueCandidates: Array<{ url: string; priority: number; index: number }> = []
	const seen = new Set<string>()

	for (const candidate of rawList) {
		if (typeof candidate !== 'string') continue
		const trimmed = candidate.trim()
		if (!trimmed || seen.has(trimmed)) continue
		seen.add(trimmed)
		uniqueCandidates.push({
			url: trimmed,
			priority: getBilibiliCdnPriority(trimmed),
			index: uniqueCandidates.length,
		})
	}

	if (uniqueCandidates.length === 0) {
		return { url: '', backupUrls: [] }
	}

	uniqueCandidates.sort((a, b) =>
		a.priority !== b.priority ? a.priority - b.priority : a.index - b.index,
	)

	return {
		url: uniqueCandidates[0]!.url,
		backupUrls: uniqueCandidates.slice(1).map((item) => item.url),
	}
}

/**
 * 从 DASH 音轨对象提取兼容驼峰与下划线字段的优选 URL 与备用 URL 列表。
 */
export function extractDashTrackUrls(track: DashAudioTrackLike): {
	url: string
	backupUrls: string[]
} {
	const primary = track.baseUrl || track.base_url || ''
	const backups = [...(track.backupUrl ?? []), ...(track.backup_url ?? [])]
	return selectPreferredBilibiliStreamUrls(primary, backups)
}
