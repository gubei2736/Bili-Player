import { getDefaultHttpClient } from '@bbplayer/shared-core'
import { getVersion } from '@tauri-apps/api/app'

export const GITHUB_REPO_OWNER = 'gubei2736'
export const GITHUB_REPO_NAME = 'Bili-Player'
export const GITHUB_RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases`
const GITHUB_LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO_OWNER}/${GITHUB_REPO_NAME}/releases/latest`
const FALLBACK_APP_VERSION = '1.1.7'
const UPDATE_CHECK_CACHE_KEY = 'bbplayer_last_update_check'
const UPDATE_CHECK_TTL_MS = 6 * 60 * 60 * 1000 // 6 小时低频静默检查缓存

export interface ReleaseUpdateInfo {
	currentVersion: string
	latestVersion: string
	hasUpdate: boolean
	releaseUrl: string
	releaseName: string
	releaseNotes: string
	publishedAt: string
	checkedAt: number
}

/**
 * 比较两个语义化版本号（兼容前缀 v 与预发布后缀）。
 * 返回值：> 0 表示 a > b，< 0 表示 a < b，0 表示相等。
 */
export function compareSemver(a: string, b: string): number {
	const normalize = (raw: string): number[] => {
		const cleaned = raw.trim().replace(/^v/i, '').split('-')[0] || '0.0.0'
		return cleaned
			.split('.')
			.slice(0, 3)
			.map((n) => {
				const parsed = parseInt(n, 10)
				return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
			})
	}
	const pa = normalize(a)
	const pb = normalize(b)
	for (let i = 0; i < 3; i++) {
		const va = pa[i] ?? 0
		const vb = pb[i] ?? 0
		if (va !== vb) return va - vb
	}
	return 0
}

export async function getCurrentAppVersion(): Promise<string> {
	try {
		const ver = await getVersion()
		if (ver && ver.trim()) return ver.trim()
	} catch {}
	return FALLBACK_APP_VERSION
}

export function getCachedUpdateInfo(): ReleaseUpdateInfo | null {
	try {
		const raw = localStorage.getItem(UPDATE_CHECK_CACHE_KEY)
		if (!raw) return null
		return JSON.parse(raw) as ReleaseUpdateInfo
	} catch {
		return null
	}
}

export async function checkLatestGithubRelease(
	force = false,
): Promise<ReleaseUpdateInfo> {
	const currentVersion = await getCurrentAppVersion()
	const cached = getCachedUpdateInfo()
	if (
		!force &&
		cached &&
		cached.currentVersion === currentVersion &&
		Date.now() - cached.checkedAt < UPDATE_CHECK_TTL_MS
	) {
		return cached
	}

	const client = getDefaultHttpClient()
	const resp = await client.fetch(GITHUB_LATEST_RELEASE_API, {
		method: 'GET',
		headers: {
			Accept: 'application/vnd.github+json',
			'User-Agent': `Bili-Player/${currentVersion}`,
		},
	})

	if (!resp.ok) {
		throw new Error(`检查更新失败 (HTTP ${resp.status})`)
	}

	const data = (await resp.json()) as {
		tag_name?: string
		name?: string
		body?: string
		html_url?: string
		published_at?: string
	}

	const latestVersion = (data.tag_name || '').trim().replace(/^v/i, '')
	if (!latestVersion) {
		throw new Error('未获取到有效的 GitHub Release 版本号')
	}

	const info: ReleaseUpdateInfo = {
		currentVersion,
		latestVersion,
		hasUpdate: compareSemver(latestVersion, currentVersion) > 0,
		releaseUrl: data.html_url || GITHUB_RELEASES_PAGE_URL,
		releaseName: data.name || `v${latestVersion}`,
		releaseNotes: (data.body || '').trim(),
		publishedAt: data.published_at || '',
		checkedAt: Date.now(),
	}

	try {
		localStorage.setItem(UPDATE_CHECK_CACHE_KEY, JSON.stringify(info))
		window.dispatchEvent(
			new CustomEvent('bbplayer:update-info-change', { detail: info }),
		)
	} catch {}

	return info
}
