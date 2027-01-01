import { errAsync, okAsync, ResultAsync } from 'neverthrow'
import type {
	ExternalAccountInfo,
	ExternalPlaylistSummary,
	ExternalTrackItem,
} from '../../types/externalMusic'
import { getDefaultHttpClient, type IHttpClient } from '../http'
import { createRequest, type RequestOptions } from './request'
import { createOption } from './utils'

const NETEASE_UA =
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

const BASE_NETEASE_COOKIE = 'os=pc; appver=2.9.7'

const COOKIE_ATTR_KEYS = new Set([
	'path',
	'domain',
	'expires',
	'max-age',
	'samesite',
	'secure',
	'httponly',
	'priority',
	'partitioned',
])

/**
 * 将 `http://` 协议的封面地址统一规范为 `https://`，以兼容桌面端严格 CSP 策略。
 */
export function normalizeExternalImageUrl(url?: string | null): string | undefined {
	if (!url || typeof url !== 'string') return undefined
	const trimmed = url.trim()
	if (!trimmed) return undefined
	if (trimmed.startsWith('//')) return `https:${trimmed}`
	if (trimmed.startsWith('http://')) return `https://${trimmed.slice(7)}`
	return trimmed
}

/**
 * 从响应头 `set-cookie`（支持 Rust 端 `\n` 拼接及标准逗号分隔）中稳健提取键值对，
 * 过滤掉 `Expires`、`Path`、`Domain` 等 Cookie 元属性。
 */
export function parseSetCookiePairs(rawSetCookie?: string | null): Record<string, string> {
	const result: Record<string, string> = {}
	if (!rawSetCookie) return result

	const entries = rawSetCookie
		.split(/\r?\n/)
		.flatMap((line) => line.split(/,(?=\s*[^;=,\s]+=)/))

	for (const entry of entries) {
		const firstPart = entry.trim().split(';')[0]?.trim()
		if (!firstPart) continue
		const eqIdx = firstPart.indexOf('=')
		if (eqIdx <= 0) continue
		const key = firstPart.slice(0, eqIdx).trim()
		const val = firstPart.slice(eqIdx + 1).trim()
		if (!key || COOKIE_ATTR_KEYS.has(key.toLowerCase())) continue
		if (val !== '') {
			result[key] = val
		}
	}
	return result
}

/**
 * 合并多个 Cookie 字符串或键值对，返回去重后的标准 Cookie 请求头字符串。
 */
export function mergeCookieStrings(
	...sources: Array<string | Record<string, string> | undefined | null>
): string {
	const merged: Record<string, string> = {}
	for (const src of sources) {
		if (!src) continue
		if (typeof src === 'string') {
			for (const part of src.split(';')) {
				const trimmed = part.trim()
				if (!trimmed) continue
				const eqIdx = trimmed.indexOf('=')
				if (eqIdx <= 0) continue
				const key = trimmed.slice(0, eqIdx).trim()
				const val = trimmed.slice(eqIdx + 1).trim()
				if (!key || COOKIE_ATTR_KEYS.has(key.toLowerCase())) continue
				if (val !== '') {
					merged[key] = val
				}
			}
		} else {
			for (const [k, v] of Object.entries(src)) {
				if (k && v !== '' && !COOKIE_ATTR_KEYS.has(k.toLowerCase())) {
					merged[k] = v
				}
			}
		}
	}
	return Object.entries(merged)
		.map(([k, v]) => `${k}=${v}`)
		.join('; ')
}

export interface NeteaseQrKeyResult {
	unikey: string
	qrUrl: string
}

export interface NeteaseQrPollResult {
	status: 'waiting' | 'scanned' | 'expired' | 'success'
	message: string
	nickname?: string
	avatarUrl?: string
	cookie?: string
}

export class NeteaseAuthApi {
	constructor(private readonly client?: IHttpClient) {}

	private get http(): IHttpClient {
		return this.client ?? getDefaultHttpClient()
	}

	/**
	 * 1. 创建网易云扫码登录 unikey
	 */
	createQrKey(): ResultAsync<NeteaseQrKeyResult, Error> {
		return ResultAsync.fromPromise(
			(async () => {
				const res = await this.http.fetch(
					`https://music.163.com/api/login/qrcode/unikey?type=1&timestamp=${Date.now()}`,
					{
						method: 'POST',
						headers: {
							Referer: 'https://music.163.com/',
							'User-Agent': NETEASE_UA,
							Cookie: BASE_NETEASE_COOKIE,
						},
					},
				)
				if (!res.ok) {
					throw new Error(`获取网易云二维码失败: HTTP ${res.status}`)
				}
				const json = (await res.json()) as any
				if (json?.code !== 200 || !json?.unikey) {
					throw new Error(json?.message || '网易云未返回有效二维码 unikey')
				}
				const unikey = String(json.unikey)
				return {
					unikey,
					qrUrl: `https://music.163.com/login?codekey=${encodeURIComponent(unikey)}`,
				}
			})(),
			(e) => (e instanceof Error ? e : new Error(String(e))),
		)
	}

	/**
	 * 2. 轮询网易云扫码状态（800 过期 / 801 待扫 / 802 待确认 / 803 成功）
	 */
	pollQrStatus(unikey: string): ResultAsync<NeteaseQrPollResult, Error> {
		return ResultAsync.fromPromise(
			(async () => {
				const res = await this.http.fetch(
					`https://music.163.com/api/login/qrcode/client/login?key=${encodeURIComponent(
						unikey,
					)}&type=1&timestamp=${Date.now()}`,
					{
						method: 'POST',
						headers: {
							Referer: 'https://music.163.com/',
							'User-Agent': NETEASE_UA,
							Cookie: BASE_NETEASE_COOKIE,
						},
					},
				)
				if (!res.ok) {
					throw new Error(`轮询网易云扫码状态失败: HTTP ${res.status}`)
				}
				const json = (await res.json()) as any
				const code = Number(json?.code)

				if (code === 800) {
					return {
						status: 'expired' as const,
						message: json?.message || '二维码已过期，请点击刷新',
					}
				}
				if (code === 801) {
					return {
						status: 'waiting' as const,
						message: json?.message || '请使用网易云音乐 App 扫码登录',
					}
				}
				if (code === 802) {
					return {
						status: 'scanned' as const,
						message: json?.message || '已扫码，请在手机上点击确认',
						nickname: json?.nickname ? String(json.nickname) : undefined,
						avatarUrl: normalizeExternalImageUrl(json?.avatarUrl),
					}
				}
				if (code === 803) {
					const setCookieRaw = res.headers.get('set-cookie') ?? ''
					const parsed = parseSetCookiePairs(setCookieRaw)
					const cookie = mergeCookieStrings(BASE_NETEASE_COOKIE, parsed)
					if (!cookie.includes('MUSIC_U=')) {
						throw new Error('登录已确认，但未获取到有效 MUSIC_U 登录凭证')
					}
					return {
						status: 'success' as const,
						message: '登录成功',
						cookie,
					}
				}
				return {
					status: 'waiting' as const,
					message: json?.message || `等待扫码 (${code})`,
				}
			})(),
			(e) => (e instanceof Error ? e : new Error(String(e))),
		)
	}

	/**
	 * 3. 使用登录态 Cookie 获取网易云账号信息（uid、昵称、头像）
	 */
	getAccountProfile(cookie: string): ResultAsync<ExternalAccountInfo, Error> {
		const mergedCookie = mergeCookieStrings(BASE_NETEASE_COOKIE, cookie)
		return ResultAsync.fromPromise(
			(async () => {
				const res = await this.http.fetch(
					`https://music.163.com/api/nuser/account/get?timestamp=${Date.now()}`,
					{
						method: 'POST',
						headers: {
							Referer: 'https://music.163.com/',
							'User-Agent': NETEASE_UA,
							Cookie: mergedCookie,
						},
					},
				)
				if (!res.ok) {
					throw new Error(`获取网易云账号信息失败: HTTP ${res.status}`)
				}
				const json = (await res.json()) as any
				if (json?.code === 301 || !json?.account?.id) {
					throw new Error('AUTH_EXPIRED: 网易云登录凭证已过期，请重新扫码登录')
				}
				const profile = json.profile || {}
				return {
					platform: 'netease' as const,
					uid: String(json.account.id),
					nickname: String(profile.nickname || json.account.userName || `用户 ${json.account.id}`),
					avatarUrl: normalizeExternalImageUrl(profile.avatarUrl),
					cookie: mergedCookie,
					updatedAt: Date.now(),
				}
			})(),
			(e) => (e instanceof Error ? e : new Error(String(e))),
		).orElse((firstErr) => {
			if (firstErr.message.startsWith('AUTH_EXPIRED')) {
				return errAsync(firstErr)
			}
			const reqOpt: RequestOptions = createOption({ cookie: mergedCookie }, 'weapi')
			if (this.client) reqOpt.client = this.client
			return createRequest<object, any>('/api/nuser/account/get', {}, reqOpt)
				.mapErr((e) => new Error(e.message || firstErr.message))
				.andThen((res) => {
					const body = res.body
					if (body?.code === 301 || !body?.account?.id) {
						return errAsync(
							new Error('AUTH_EXPIRED: 网易云登录凭证已过期，请重新扫码登录'),
						)
					}
					const profile = body.profile || {}
					return okAsync({
						platform: 'netease' as const,
						uid: String(body.account.id),
						nickname: String(
							profile.nickname || body.account.userName || `用户 ${body.account.id}`,
						),
						avatarUrl: normalizeExternalImageUrl(profile.avatarUrl),
						cookie: mergedCookie,
						updatedAt: Date.now(),
					})
				})
		})
	}

	/**
	 * 4. 拉取账号全部歌单（包含我喜欢的音乐、自建歌单与收藏歌单）
	 */
	getUserPlaylists(
		uid: string,
		cookie: string,
	): ResultAsync<ExternalPlaylistSummary[], Error> {
		const mergedCookie = mergeCookieStrings(BASE_NETEASE_COOKIE, cookie)
		return ResultAsync.fromPromise(
			(async () => {
				const form = new URLSearchParams({
					uid,
					limit: '1000',
					offset: '0',
					includeVideo: 'true',
				})
				const res = await this.http.fetch(
					`https://music.163.com/api/user/playlist`,
					{
						method: 'POST',
						headers: {
							'Content-Type': 'application/x-www-form-urlencoded',
							Referer: 'https://music.163.com/',
							'User-Agent': NETEASE_UA,
							Cookie: mergedCookie,
						},
						body: form.toString(),
					},
				)
				if (!res.ok) {
					throw new Error(`获取网易云歌单列表失败: HTTP ${res.status}`)
				}
				const json = (await res.json()) as any
				if (json?.code === 301) {
					throw new Error('AUTH_EXPIRED: 网易云登录凭证已过期，请重新扫码登录')
				}
				if (json?.code !== 200 || !Array.isArray(json?.playlist)) {
					throw new Error(json?.message || '网易云歌单列表返回异常')
				}
				return (json.playlist as any[]).map((pl, idx) => ({
					id: String(pl.id),
					platform: 'netease' as const,
					name: String(pl.name || '未命名歌单'),
					coverUrl: normalizeExternalImageUrl(pl.coverImgUrl),
					trackCount: Number(pl.trackCount || 0),
					creatorName: pl.creator?.nickname ? String(pl.creator.nickname) : undefined,
					isFavorite: Number(pl.specialType) === 5 || idx === 0,
					isSubscribed: Boolean(pl.subscribed),
				}))
			})(),
			(e) => (e instanceof Error ? e : new Error(String(e))),
		)
	}

	/**
	 * 5. 拉取网易云歌单完整曲目（自动通过 trackIds 分批补齐大歌单）
	 */
	getPlaylistTracks(
		playlistId: string,
		cookie: string,
	): ResultAsync<ExternalTrackItem[], Error> {
		const mergedCookie = mergeCookieStrings(BASE_NETEASE_COOKIE, cookie)
		return ResultAsync.fromPromise(
			(async () => {
				const form = new URLSearchParams({
					id: playlistId,
					n: '1000',
					s: '0',
				})
				const res = await this.http.fetch(
					`https://music.163.com/api/v6/playlist/detail`,
					{
						method: 'POST',
						headers: {
							'Content-Type': 'application/x-www-form-urlencoded',
							Referer: 'https://music.163.com/',
							'User-Agent': NETEASE_UA,
							Cookie: mergedCookie,
						},
						body: form.toString(),
					},
				)
				if (!res.ok) {
					throw new Error(`获取网易云歌单详情失败: HTTP ${res.status}`)
				}
				const json = (await res.json()) as any
				if (json?.code === 301) {
					throw new Error('AUTH_EXPIRED: 网易云登录凭证已过期，请重新扫码登录')
				}
				const playlist = json?.playlist
				if (json?.code !== 200 || !playlist) {
					throw new Error(json?.message || '获取网易云歌单详情返回异常')
				}

				const rawTracks: any[] = Array.isArray(playlist.tracks) ? playlist.tracks : []
				const trackIds: number[] = Array.isArray(playlist.trackIds)
					? playlist.trackIds.map((t: any) => Number(t.id)).filter((id: number) => id > 0)
					: []

				const songById = new Map<number, any>()
				for (const song of rawTracks) {
					if (song?.id) {
						songById.set(Number(song.id), song)
					}
				}

				// 若歌单超过首屏返回数量，按 400 首分片调用 /api/v3/song/detail 补全
				const missingIds = trackIds.filter((id) => !songById.has(id))
				const BATCH_SIZE = 400
				for (let i = 0; i < missingIds.length; i += BATCH_SIZE) {
					const chunk = missingIds.slice(i, i + BATCH_SIZE)
					const detailForm = new URLSearchParams({
						c: JSON.stringify(chunk.map((id) => ({ id }))),
					})
					try {
						const detailRes = await this.http.fetch(
							'https://music.163.com/api/v3/song/detail',
							{
								method: 'POST',
								headers: {
									'Content-Type': 'application/x-www-form-urlencoded',
									Referer: 'https://music.163.com/',
									'User-Agent': NETEASE_UA,
									Cookie: mergedCookie,
								},
								body: detailForm.toString(),
							},
						)
						if (detailRes.ok) {
							const detailJson = (await detailRes.json()) as any
							if (Array.isArray(detailJson?.songs)) {
								for (const song of detailJson.songs) {
									if (song?.id) {
										songById.set(Number(song.id), song)
									}
								}
							}
						}
					} catch {
						// 单批补全失败时保留已有曲目，避免整份歌单失败
					}
				}

				const orderedSongs =
					trackIds.length > 0
						? trackIds.map((id) => songById.get(id)).filter(Boolean)
						: rawTracks

				return orderedSongs.map((song: any): ExternalTrackItem => {
					const songId = String(song.id)
					const artistList: string[] = Array.isArray(song.ar)
						? song.ar.map((a: any) => String(a?.name || '').trim()).filter(Boolean)
						: Array.isArray(song.artists)
							? song.artists.map((a: any) => String(a?.name || '').trim()).filter(Boolean)
							: []
					return {
						sourceKey: `netease:${songId}`,
						platform: 'netease',
						remoteId: songId,
						title: String(song.name || '未知歌曲'),
						artist: artistList.join(' / ') || '未知歌手',
						artists: artistList,
						album: song.al?.name || song.album?.name || undefined,
						coverUrl: normalizeExternalImageUrl(song.al?.picUrl || song.album?.picUrl),
						duration: Math.round(Number(song.dt ?? song.duration ?? 0) / 1000),
					}
				})
			})(),
			(e) => (e instanceof Error ? e : new Error(String(e))),
		)
	}
}

export const neteaseAuthApi = new NeteaseAuthApi()
