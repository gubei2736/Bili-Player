import { decode } from 'he'
import type { BilibiliSearchVideo } from '../../types/bilibili'
import type { GenericTrack } from '../../types/playlist'

export const BLACKLIST_ZONES = new Set([26, 29, 31, 201, 238])
export const PRIORITY_ZONES = new Set([193, 130, 267])

export function gaussian(x: number, sigma: number): number {
	return Math.exp(-(x * x) / (2 * sigma * sigma))
}

export function lcs(s1: string, s2: string): number {
	const m = s1.length
	const n = s2.length
	const dp: number[][] = Array.from({ length: m + 1 }, (): number[] =>
		new Array<number>(n + 1).fill(0),
	)

	for (let i = 1; i <= m; i++) {
		for (let j = 1; j <= n; j++) {
			if (s1[i - 1] === s2[j - 1]) {
				dp[i][j] = dp[i - 1][j - 1] + 1
			} else {
				dp[i][j] = Math.max(dp[i - 1][j], dp[i][j - 1])
			}
		}
	}

	return dp[m][n]
}

export function lcsScore(s1: string, s2: string): number {
	if (s1.length === 0 || s2.length === 0) return 0
	const lcsLen = lcs(s1, s2)
	return lcsLen / Math.max(s1.length, s2.length)
}

export function cleanString(str: string): string {
	return str.toLowerCase().replace(/[^\w\u4e00-\u9fa5]/g, '')
}

export function parseDurationString(durationStr: string): number {
	const parts = durationStr.split(':').map(Number)
	if (parts.length === 3) {
		return parts[0] * 3600 + parts[1] * 60 + parts[2]
	} else if (parts.length === 2) {
		return parts[0] * 60 + parts[1]
	}
	return 0
}

export function selectBestMatchVideo(
	results: BilibiliSearchVideo[],
	targetSong: GenericTrack,
): BilibiliSearchVideo | null {
	const targetDurationSec = targetSong.duration / 1000
	const cleanTargetTitle = cleanString(targetSong.title)
	const cleanTargetArtists = targetSong.artists
		.map((a) => cleanString(a))
		.filter(Boolean)

	const candidates: Array<{ video: BilibiliSearchVideo; score: number }> = []

	for (const video of results) {
		if (BLACKLIST_ZONES.has(video.typeid)) {
			continue
		}

		const videoDurationSec = parseDurationString(video.duration)
		const durationDiff =
			targetDurationSec > 0
				? Math.abs(videoDurationSec - targetDurationSec)
				: 0

		if (targetDurationSec > 0 && durationDiff > 60) {
			continue
		}

		const rawTitle = decode(video.title.replace(/<[^>]+>/g, ''))
		const cleanVideoTitle = cleanString(rawTitle)
		const cleanAuthor = cleanString(video.author || '')

		let titleScore = lcsScore(cleanTargetTitle, cleanVideoTitle)
		if (
			cleanTargetTitle.length > 0 &&
			cleanVideoTitle.includes(cleanTargetTitle)
		) {
			titleScore = Math.max(titleScore, 0.92)
		}

		let artistScore = 0
		if (cleanTargetArtists.length === 0) {
			artistScore = 0.5
		} else {
			for (const artist of cleanTargetArtists) {
				if (
					cleanVideoTitle.includes(artist) ||
					cleanAuthor.includes(artist)
				) {
					artistScore = 1
					break
				}
				artistScore = Math.max(
					artistScore,
					lcsScore(artist, cleanVideoTitle),
					lcsScore(artist, cleanAuthor),
				)
			}
		}

		const durationScore =
			targetDurationSec > 0 ? gaussian(durationDiff, 15) : 0.7
		const zoneBonus = PRIORITY_ZONES.has(video.typeid) ? 0.08 : 0

		const totalScore =
			titleScore * 0.52 +
			artistScore * 0.25 +
			durationScore * 0.23 +
			zoneBonus

		if (totalScore >= 0.35 && titleScore >= 0.25) {
			candidates.push({ video, score: totalScore })
		}
	}

	candidates.sort((a, b) => b.score - a.score)
	return candidates[0]?.video ?? null
}
