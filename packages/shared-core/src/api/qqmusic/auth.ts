import { decode } from 'he'
import { ResultAsync } from 'neverthrow'
import type {
	ExternalAccountInfo,
	ExternalPlaylistSummary,
	ExternalTrackItem,
} from '../../types/externalMusic'
import { getDefaultHttpClient, type IHttpClient } from '../http'
import {
	mergeCookieStrings,
	normalizeExternalImageUrl,
	parseSetCookiePairs,
} from '../netease/auth'

const QQ_UA =
	'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

const QQ_LOGIN_APPID = '716027609'
const QQ_OAUTH_CLIENT_ID = '100497308'
const QQ_REDIRECT_URI =
	'https://y.qq.com/portal/wx_redirect.html?login_type=1&surl=https://y.qq.com/'

/**
 * 腾讯 ptlogin2 经典 hash33 算法，根据 qrsig 计算 ptqrtoken。
 */
export function computeHash33(qrsig: string): number {
	let e = 0
	for (let i = 0; i < qrsig.length; i++) {
		e += (e << 5) + qrsig.charCodeAt(i)
	}
	return 2147483647 & e
}

/**
 * QQ 音乐接口经典 g_tk (DJB hash) 签名算法，入参为 p_skey / qqmusic_key / qm_keyst。
 */
export function computeQQGtk(key: string): number {
	let hash = 5381
	for (let i = 0; i < key.length; i++) {
		hash += (hash << 5) + key.charCodeAt(i)
	}
	return hash & 0x7fffffff
}

/**
 * 解析腾讯 ptqrlogin 返回的 ptuiCB('code','...','url','...','msg','nick') 回调参数数组。
 */
export function parsePtuiCB(rawText: string): string[] {
	const match = rawText.match(/ptuiCB\(([\s\S]*?)\)\s*;?\s*$/)
	if (!match) return []
	const args: string[] = []
	const regex = /'((?:\\'|[^'])*)'/g
	let m: RegExpExecArray | null
	while ((m = regex.exec(match[1]!)) !== null) {
		args.push(m[1]!.replace(/\\'/g, "'"))
	}
	return args
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
	const bytes = new Uint8Array(buffer)
	let binary = ''
	const chunkSize = 0x8000
	for (let i = 0; i < bytes.length; i += chunkSize) {
		binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
	}
	return btoa(binary)
}

function extractNumericUin(rawUin?: string | null): string {
	if (!rawUin) return ''
	const digits = rawUin.replace(/^o0*/i, '').replace(/\D/g, '')
	return digits || rawUin.trim()
}

function extractCookieValue(cookieStr: string, name: string): string {
	const parts = cookieStr.split(';')
	for (const part of parts) {
		const trimmed = part.trim()
		const eqIdx = trimmed.indexOf('=')
		if (eqIdx <= 0) continue
		if (trimmed.slice(0, eqIdx).trim() === name) {
			return trimmed.slice(eqIdx + 1).trim()
		}
	}
	return ''
}

export interface QQMusicQrResult {
	qrDataUrl: string
	qrsig: string
	ptqrtoken: number
}

export interface QQMusicQrPollResult {
	status: 'waiting' | 'scanned' | 'expired' | 'success'
	message: string
	nickname?: string
	account?: ExternalAccountInfo
}

export class QQMusicAuthApi {
	constructor(private readonly client?: IHttpClient) {}

	private get http(): IHttpClient {
		return this.client ?? getDefaultHttpClient()
	}

	/**
	 * 1. 获取 QQ 音乐扫码登录二维码 PNG 及 qrsig / ptqrtoken
	 */
	createQrCode(): ResultAsync<QQMusicQrResult, Error> {
		return ResultAsync.fromPromise(
			(async () => {
				const url = `https://ssl.ptlogin2.qq.com/ptqrshow?appid=${QQ_LOGIN_APPID}&e=2&l=M&s=3&d=72&v=4&t=${Math.random()}&daid=383&pt_3rd_aid=${QQ_OAUTH_CLIENT_ID}`
				const res = await this.http.fetch(url, {
					method: 'GET',
					headers: {
						Referer: 'https://xui.ptlogin2.qq.com/',
						'User-Agent': QQ_UA,
					},
				})
				if (!res.ok) {
					throw new Error(`获取 QQ 音乐二维码失败: HTTP ${res.status}`)
				}
				const cookies = parseSetCookiePairs(res.headers.get('set-cookie'))
				const qrsig = cookies.qrsig
				if (!qrsig) {
					throw new Error('QQ 音乐未返回有效 qrsig 登录凭证')
				}
				const buf = await res.arrayBuffer()
				const base64 = arrayBufferToBase64(buf)
				return {
					qrDataUrl: `data:image/png;base64,${base64}`,
					qrsig,
					ptqrtoken: computeHash33(qrsig),
				}
			})(),
			(e) => (e instanceof Error ? e : new Error(String(e))),
		)
	}

	/**
	 * 2. 轮询 QQ 扫码状态；确认后自动完成 check_sig -> OAuth authorize -> musicu.fcg 换票
	 */
	pollQrStatus(
		qrsig: string,
		ptqrtoken: number,
	): ResultAsync<QQMusicQrPollResult, Error> {
		return ResultAsync.fromPromise(
			(async () => {
				const pollUrl =
					`https://ssl.ptlogin2.qq.com/ptqrlogin?u1=${encodeURIComponent(
						'https://graph.qq.com/oauth2.0/login_jump',
					)}&ptqrtoken=${ptqrtoken}&ptredirect=0&h=1&t=1&g=1&from_ui=1&ptlang=2052&action=0-0-${Date.now()}&js_ver=23111510&js_type=1&login_sig=&pt_uistyle=40&aid=${QQ_LOGIN_APPID}&daid=383&pt_3rd_aid=${QQ_OAUTH_CLIENT_ID}&`

				const res = await this.http.fetch(pollUrl, {
					method: 'GET',
					headers: {
						Cookie: `qrsig=${qrsig}`,
						Referer: 'https://xui.ptlogin2.qq.com/',
						'User-Agent': QQ_UA,
					},
				})
				if (!res.ok) {
					throw new Error(`轮询 QQ 音乐扫码状态失败: HTTP ${res.status}`)
				}
				const text = await res.text()
				const args = parsePtuiCB(text)
				const code = args[0] || ''
				const checkSigUrl = args[2] || ''
				const msg = args[4] || ''
				const nickFromCb = args[5] || ''

				if (code === '66') {
					return {
						status: 'waiting' as const,
						message: '请使用手机 QQ 扫码登录 QQ 音乐',
					}
				}
				if (code === '67') {
					return {
						status: 'scanned' as const,
						message: '已扫码，请在手机 QQ 上点击确认登录',
						nickname: nickFromCb || undefined,
					}
				}
				if (code === '65') {
					return {
						status: 'expired' as const,
						message: '二维码已失效，请点击刷新',
					}
				}
				if (code === '0' && checkSigUrl) {
					const pollCookies = parseSetCookiePairs(res.headers.get('set-cookie'))
					const account = await this.exchangeCheckSigForAccount(
						checkSigUrl,
						pollCookies,
						nickFromCb,
					)
					return {
						status: 'success' as const,
						message: '登录成功',
						nickname: account.nickname,
						account,
					}
				}

				return {
					status: 'waiting' as const,
					message: msg || `等待扫码 (${code})`,
				}
			})(),
			(e) => (e instanceof Error ? e : new Error(String(e))),
		)
	}

	/**
	 * 内部换票流程：check_sig -> OAuth authorize 获取 code -> musicu.fcg 换取 qm_keyst / uin
	 */
	private async exchangeCheckSigForAccount(
		checkSigUrl: string,
		initialCookies: Record<string, string>,
		fallbackNickname: string,
	): Promise<ExternalAccountInfo> {
		let cookieJar: Record<string, string> = { ...initialCookies }

		// Step A: 单步访问 check_sig（不自动跟随重定向，精准捕获 p_skey / p_uin）
		const sigRes = await this.http.fetch(checkSigUrl, {
			method: 'GET',
			headers: {
				Cookie: mergeCookieStrings(cookieJar),
				Referer: 'https://xui.ptlogin2.qq.com/',
				'User-Agent': QQ_UA,
			},
			followRedirects: false,
		})
		cookieJar = {
			...cookieJar,
			...parseSetCookiePairs(sigRes.headers.get('set-cookie')),
		}

		// 若 check_sig 返回 302 跳转至 graph.qq.com/oauth2.0/login_jump，再单步请求一次收集完整 Cookie
		const sigLocation = sigRes.headers.get('location')
		if (sigLocation && sigLocation.startsWith('http')) {
			try {
				const jumpRes = await this.http.fetch(sigLocation, {
					method: 'GET',
					headers: {
						Cookie: mergeCookieStrings(cookieJar),
						Referer: 'https://xui.ptlogin2.qq.com/',
						'User-Agent': QQ_UA,
					},
					followRedirects: false,
				})
				cookieJar = {
					...cookieJar,
					...parseSetCookiePairs(jumpRes.headers.get('set-cookie')),
				}
			} catch {
				// 忽略 login_jump 非关键错误
			}
		}

		const pSkey = cookieJar.p_skey || cookieJar.skey || ''
		if (!pSkey) {
			throw new Error('QQ 授权握手未返回 p_skey，可重试扫码或通过底部粘贴网页 Cookie 导入')
		}

		// Step B: 向 graph.qq.com/oauth2.0/authorize 申请 OAuth authorization code
		const gtk = computeQQGtk(pSkey)
		const authForm = new URLSearchParams({
			response_type: 'code',
			client_id: QQ_OAUTH_CLIENT_ID,
			redirect_uri: QQ_REDIRECT_URI,
			scope: 'get_user_info,get_app_friends',
			state: 'state',
			switch: '',
			from_ptlogin: '1',
			src: '1',
			update_auth: '1',
			openapi: '1010_1030',
			g_tk: String(gtk),
			auth_time: String(Date.now()),
			ui: `${Date.now()}`,
		})

		const authRes = await this.http.fetch('https://graph.qq.com/oauth2.0/authorize', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/x-www-form-urlencoded',
				Cookie: mergeCookieStrings(cookieJar),
				Origin: 'https://graph.qq.com',
				Referer: 'https://graph.qq.com/oauth2.0/show?which=Login&display=pc',
				'User-Agent': QQ_UA,
			},
			body: authForm.toString(),
			followRedirects: false,
		})

		cookieJar = {
			...cookieJar,
			...parseSetCookiePairs(authRes.headers.get('set-cookie')),
		}
		const authLocation = authRes.headers.get('location') || ''
		const codeMatch = authLocation.match(/[?&]code=([^&]+)/)
		const oauthCode = codeMatch ? decodeURIComponent(codeMatch[1]!) : ''

		if (!oauthCode) {
			throw new Error('QQ 音乐 OAuth 授权未返回 code（可能触发风控），请重试或使用粘贴 Cookie 登录')
		}

		// Step C: 通过 QQ 音乐 musicu.fcg 将 OAuth code 兑换为 qm_keyst 与 musicid
		const loginPayload = {
			comm: {
				g_tk: 5381,
				platform: 'yqq',
				ct: 24,
				cv: 0,
			},
			req: {
				module: 'QQConnectLogin.LoginServer',
				method: 'QQLogin',
				param: {
					code: oauthCode,
				},
			},
		}

		const musicuRes = await this.http.fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json;charset=utf-8',
				Origin: 'https://y.qq.com',
				Referer: 'https://y.qq.com/',
				Cookie: mergeCookieStrings(cookieJar),
				'User-Agent': QQ_UA,
			},
			body: JSON.stringify(loginPayload),
		})

		const musicuCookies = parseSetCookiePairs(musicuRes.headers.get('set-cookie'))
		const musicuJson = (await musicuRes.json().catch(() => ({}))) as any
		const loginData = musicuJson?.req?.data || {}

		const finalCookies: Record<string, string> = {
			...cookieJar,
			...musicuCookies,
		}
		if (loginData.musickey) {
			finalCookies.qm_keyst = String(loginData.musickey)
			finalCookies.qqmusic_key = String(loginData.musickey)
		}
		if (loginData.musicid) {
			finalCookies.uin = String(loginData.musicid)
			finalCookies.wxuin = String(loginData.musicid)
		}
		if (loginData.euin) {
			finalCookies.euin = String(loginData.euin)
		}
		finalCookies.tmeLoginType = '2'

		const uid =
			extractNumericUin(
				String(loginData.musicid || finalCookies.uin || finalCookies.p_uin || ''),
			) || ''
		const keyForGtk =
			finalCookies.qm_keyst ||
			finalCookies.qqmusic_key ||
			finalCookies.p_skey ||
			finalCookies.skey ||
			''

		if (!uid || !keyForGtk) {
			throw new Error('QQ 音乐票据兑换未返回有效 uin/qm_keyst，请尝试重新扫码或手动粘贴 Cookie')
		}

		return {
			platform: 'qqmusic',
			uid,
			nickname: String(loginData.nick || fallbackNickname || `QQ用户 ${uid}`),
			avatarUrl: normalizeExternalImageUrl(loginData.headimgurl),
			cookie: mergeCookieStrings(finalCookies),
			gTk: String(computeQQGtk(keyForGtk)),
			updatedAt: Date.now(),
		}
	}

	/**
	 * 2b. 解析用户手动粘贴的 QQ 音乐网页 Cookie 构造账号对象（兜底方案）
	 */
	buildAccountFromManualCookie(rawCookie: string): ExternalAccountInfo {
		const cleaned = mergeCookieStrings(rawCookie)
		const rawUin =
			extractCookieValue(cleaned, 'uin') ||
			extractCookieValue(cleaned, 'p_uin') ||
			extractCookieValue(cleaned, 'wxuin') ||
			extractCookieValue(cleaned, 'o_cookie')
		const uid = extractNumericUin(rawUin)
		const key =
			extractCookieValue(cleaned, 'qm_keyst') ||
			extractCookieValue(cleaned, 'qqmusic_key') ||
			extractCookieValue(cleaned, 'p_skey') ||
			extractCookieValue(cleaned, 'skey')
		if (!uid || !key) {
			throw new Error('Cookie 中缺少 uin 或 qm_keyst / qqmusic_key / p_skey，请从 y.qq.com 复制完整 Cookie')
		}
		return {
			platform: 'qqmusic',
			uid,
			nickname: `QQ用户 ${uid}`,
			cookie: cleaned,
			gTk: String(computeQQGtk(key)),
			updatedAt: Date.now(),
		}
	}

	/**
	 * 3. 拉取 QQ 音乐账号歌单列表（我喜欢 + 自建歌单 + 收藏歌单）并顺带刷新账号昵称/头像
	 */
	getUserPlaylists(account: ExternalAccountInfo): ResultAsync<
		{
			playlists: ExternalPlaylistSummary[]
			profileUpdate?: { nickname?: string; avatarUrl?: string }
		},
		Error
	> {
		return ResultAsync.fromPromise(
			(async () => {
				const key =
					extractCookieValue(account.cookie, 'qm_keyst') ||
					extractCookieValue(account.cookie, 'qqmusic_key') ||
					extractCookieValue(account.cookie, 'p_skey') ||
					extractCookieValue(account.cookie, 'skey')
				const gTk = account.gTk || (key ? String(computeQQGtk(key)) : '5381')
				const headers = {
					Referer: 'https://y.qq.com/',
					Origin: 'https://y.qq.com',
					Cookie: account.cookie,
					'User-Agent': QQ_UA,
				}

				const playlistMap = new Map<string, ExternalPlaylistSummary>()
				let nickname: string | undefined
				let avatarUrl: string | undefined

				// (1) 主页概览接口：包含昵称、头像、「我喜欢」以及主要自建歌单
				const homeUrl = `https://c.y.qq.com/rsc/fcgi-bin/fcg_get_profile_homepage.fcg?cid=205360838&userid=${encodeURIComponent(
					account.uid,
				)}&reqfrom=1&reqtype=0&format=json&inCharset=utf8&outCharset=utf-8&g_tk=${gTk}&loginUin=${encodeURIComponent(
					account.uid,
				)}&hostUin=0&platform=yqq.json&needNewCode=0`
				const homeRes = await this.http.fetch(homeUrl, { headers })
				if (homeRes.ok) {
					const homeJson = (await homeRes.json().catch(() => null)) as any
					if (homeJson?.code === 1000) {
						throw new Error('AUTH_EXPIRED: QQ 音乐登录态已过期，请重新扫码登录')
					}
					const data = homeJson?.data
					if (data?.creator) {
						if (data.creator.nick) nickname = decode(String(data.creator.nick))
						if (data.creator.headpic) {
							avatarUrl = normalizeExternalImageUrl(String(data.creator.headpic))
						}
					}
					// 「我喜欢」及默认歌单常在 mymusic[0]
					if (Array.isArray(data?.mymusic)) {
						for (const item of data.mymusic) {
							const id = String(item?.id || '')
							if (!id || id === '0') continue
							playlistMap.set(id, {
								id,
								platform: 'qqmusic',
								name: decode(String(item.title || '我喜欢')),
								coverUrl: normalizeExternalImageUrl(item.laypic || item.picurl),
								trackCount: Number(item.num0 || 0),
								creatorName: nickname || account.nickname,
								isFavorite: true,
								isSubscribed: false,
							})
						}
					}
					if (Array.isArray(data?.mydiss?.list)) {
						for (const d of data.mydiss.list) {
							const id = String(d?.dissid || '')
							if (!id || id === '0') continue
							const subtitleNumMatch = String(d?.subtitle || '').match(/(\d+)/)
							playlistMap.set(id, {
								id,
								platform: 'qqmusic',
								name: decode(String(d.title || '未命名歌单')),
								coverUrl: normalizeExternalImageUrl(d.picurl),
								trackCount: subtitleNumMatch ? Number(subtitleNumMatch[1]) : 0,
								creatorName: nickname || account.nickname,
								isFavorite: false,
								isSubscribed: false,
							})
						}
					}
				}

				// (2) 自建歌单完整列表（补充首页可能截断的自建歌单，包含真实 tid / song_cnt）
				try {
					const createdUrl = `https://c.y.qq.com/rsc/fcgi-bin/fcg_user_created_diss?hostuin=${encodeURIComponent(
						account.uid,
					)}&sin=0&size=200&g_tk=${gTk}&loginUin=${encodeURIComponent(
						account.uid,
					)}&hostUin=0&format=json&inCharset=utf8&outCharset=utf-8&platform=yqq.json&needNewCode=0`
					const createdRes = await this.http.fetch(createdUrl, { headers })
					if (createdRes.ok) {
						const createdJson = (await createdRes.json().catch(() => null)) as any
						const list = createdJson?.data?.disslist
						if (Array.isArray(list)) {
							for (const d of list) {
								const tid = String(d?.tid || '')
								if (!tid || tid === '0') continue
								const isFav = Number(d.dirid) === 201 || String(d.diss_name) === '我喜欢'
								const existing = playlistMap.get(tid)
								playlistMap.set(tid, {
									id: tid,
									platform: 'qqmusic',
									name: decode(String(d.diss_name || existing?.name || '未命名歌单')),
									coverUrl:
										normalizeExternalImageUrl(d.diss_cover) || existing?.coverUrl,
									trackCount: Number(d.song_cnt ?? existing?.trackCount ?? 0),
									creatorName: nickname || account.nickname,
									isFavorite: isFav || existing?.isFavorite,
									isSubscribed: false,
								})
							}
						}
					}
				} catch {
					// 忽略补充接口失败
				}

				// (3) 收藏的他人歌单列表
				try {
					const favUrl = `https://c.y.qq.com/fav/fcgi-bin/fcg_get_profile_order_asset.fcg?ct=20&cid=205360956&userid=${encodeURIComponent(
						account.uid,
					)}&reqtype=3&sin=0&ein=100&g_tk=${gTk}&loginUin=${encodeURIComponent(
						account.uid,
					)}&format=json&inCharset=utf8&outCharset=utf-8&platform=yqq.json&needNewCode=0`
					const favRes = await this.http.fetch(favUrl, { headers })
					if (favRes.ok) {
						const favJson = (await favRes.json().catch(() => null)) as any
						const cdlist = favJson?.data?.cdlist
						if (Array.isArray(cdlist)) {
							for (const cd of cdlist) {
								const id = String(cd?.dissid || '')
								if (!id || id === '0' || playlistMap.has(id)) continue
								playlistMap.set(id, {
									id,
									platform: 'qqmusic',
									name: decode(String(cd.dissname || '收藏歌单')),
									coverUrl: normalizeExternalImageUrl(cd.logo),
									trackCount: Number(cd.songnum || 0),
									creatorName: cd.nickname ? decode(String(cd.nickname)) : undefined,
									isFavorite: false,
									isSubscribed: true,
								})
							}
						}
					}
				} catch {
					// 忽略收藏列表接口失败
				}

				const playlists = Array.from(playlistMap.values()).sort((a, b) => {
					if (a.isFavorite && !b.isFavorite) return -1
					if (!a.isFavorite && b.isFavorite) return 1
					if (!a.isSubscribed && b.isSubscribed) return -1
					if (a.isSubscribed && !b.isSubscribed) return 1
					return 0
				})

				if (playlists.length === 0) {
					throw new Error('未拉取到任何 QQ 音乐歌单，请检查登录状态是否有效或账号是否存在歌单')
				}

				return {
					playlists,
					profileUpdate: nickname || avatarUrl ? { nickname, avatarUrl } : undefined,
				}
			})(),
			(e) => (e instanceof Error ? e : new Error(String(e))),
		)
	}

	/**
	 * 4. 分页拉取 QQ 音乐歌单全部曲目（优先 musicu.fcg，失败降级 fcg_ucc_getcdinfo_byids_cp）
	 */
	getPlaylistTracks(
		playlistId: string,
		account: ExternalAccountInfo,
	): ResultAsync<ExternalTrackItem[], Error> {
		return ResultAsync.fromPromise(
			(async () => {
				const key =
					extractCookieValue(account.cookie, 'qm_keyst') ||
					extractCookieValue(account.cookie, 'qqmusic_key') ||
					extractCookieValue(account.cookie, 'p_skey') ||
					extractCookieValue(account.cookie, 'skey')
				const gTk = account.gTk || (key ? String(computeQQGtk(key)) : '5381')
				const disstidNum = Number(playlistId)

				const allSongs: ExternalTrackItem[] = []
				const seenMids = new Set<string>()

				const mapQQSong = (song: any): ExternalTrackItem | null => {
					const mid = String(song?.mid || song?.songmid || '').trim()
					if (!mid || seenMids.has(mid)) return null
					seenMids.add(mid)
					const singers: string[] = Array.isArray(song?.singer)
						? song.singer
								.map((s: any) => decode(String(s?.name || '').trim()))
								.filter(Boolean)
						: []
					const albumMid = String(song?.album?.mid || song?.albummid || '').trim()
					const albumName = song?.album?.name || song?.albumname
					return {
						sourceKey: `qqmusic:${mid}`,
						platform: 'qqmusic',
						remoteId: mid,
						title: decode(String(song?.name || song?.songname || '未知歌曲')),
						artist: singers.join(' / ') || '未知歌手',
						artists: singers,
						album: albumName ? decode(String(albumName)) : undefined,
						coverUrl: albumMid
							? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${albumMid}.jpg`
							: undefined,
						duration: Number(song?.interval || 0),
					}
				}

				// 优先通过 musicu.fcg 分页获取完整曲目
				if (!Number.isNaN(disstidNum) && disstidNum > 0) {
					const PAGE_SIZE = 300
					let begin = 0
					let total = Number.MAX_SAFE_INTEGER

					while (begin < total && begin < 5000) {
						const body = {
							comm: {
								ct: '24',
								cv: '0',
								uin: account.uid || '0',
								g_tk: Number(gTk) || 5381,
							},
							req: {
								module: 'music.srfDissInfo.aiDissInfo',
								method: 'uniform_get_Dissinfo',
								param: {
									disstid: disstidNum,
									enc_host_uin: '',
									tag: 1,
									userinfo: 1,
									song_begin: begin,
									song_num: PAGE_SIZE,
								},
							},
						}

						const res = await this.http.fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
							method: 'POST',
							headers: {
								'Content-Type': 'application/json;charset=utf-8',
								Referer: 'https://y.qq.com/',
								Origin: 'https://y.qq.com',
								Cookie: account.cookie,
								'User-Agent': QQ_UA,
							},
							body: JSON.stringify(body),
						})
						if (!res.ok) break
						const json = (await res.json().catch(() => null)) as any
						const data = json?.req?.data
						if (json?.req?.code === 1000) {
							throw new Error('AUTH_EXPIRED: QQ 音乐登录态已过期，请重新扫码登录')
						}
						const list = Array.isArray(data?.songlist) ? data.songlist : []
						if (typeof data?.total_song_num === 'number') {
							total = data.total_song_num
						} else if (typeof data?.dirinfo?.songnum === 'number') {
							total = data.dirinfo.songnum
						}
						for (const song of list) {
							const mapped = mapQQSong(song)
							if (mapped) allSongs.push(mapped)
						}
						if (list.length < PAGE_SIZE) break
						begin += PAGE_SIZE
					}
				}

				if (allSongs.length > 0) {
					return allSongs
				}

				// 降级经典接口 fcg_ucc_getcdinfo_byids_cp.fcg
				const params = new URLSearchParams({
					type: '1',
					json: '1',
					utf8: '1',
					onlysong: '0',
					disstid: playlistId,
					format: 'json',
					g_tk: gTk,
					loginUin: account.uid || '0',
					hostUin: '0',
					inCharset: 'utf8',
					outCharset: 'utf-8',
					notice: '0',
					platform: 'yqq.json',
					needNewCode: '0',
				})
				const fallbackRes = await this.http.fetch(
					`https://c.y.qq.com/qzone/fcg-bin/fcg_ucc_getcdinfo_byids_cp.fcg?${params.toString()}`,
					{
						headers: {
							Referer: 'https://y.qq.com/',
							Cookie: account.cookie,
							'User-Agent': QQ_UA,
						},
					},
				)
				if (!fallbackRes.ok) {
					throw new Error(`获取 QQ 音乐歌单曲目失败: HTTP ${fallbackRes.status}`)
				}
				const fallbackJson = (await fallbackRes.json()) as any
				if (fallbackJson?.code === 1000) {
					throw new Error('AUTH_EXPIRED: QQ 音乐登录态已过期，请重新扫码登录')
				}
				const list = fallbackJson?.cdlist?.[0]?.songlist ?? []
				for (const song of list) {
					const mapped = mapQQSong(song)
					if (mapped) allSongs.push(mapped)
				}
				return allSongs
			})(),
			(e) => (e instanceof Error ? e : new Error(String(e))),
		)
	}
}

export const qqMusicAuthApi = new QQMusicAuthApi()
