import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'

import {
	getDefaultCookieProvider,
	parseCookieToObject,
} from '../api/cookie'
import { bilibiliApi } from '../api/bilibili/api'
import type { BilibiliUserInfo } from '../types/bilibili'
import {
	getDefaultStateStorage,
	getSecureCredentialStorage,
} from './storage'

const BILIBILI_AUTH_SECRET_KEY = 'bilibili_auth_cookie'

export interface AuthState {
	isLoggedIn: boolean
	userInfo: BilibiliUserInfo | null
	bilibiliCookie: Record<string, string> | null
	isLoading: boolean
	error: string | null

	setCookie: (cookie: Record<string, string> | string) => void
	setUserInfo: (user: BilibiliUserInfo | null) => void
	hydrateAuthSecret: () => Promise<void>
	fetchUserInfo: () => Promise<void>
	logout: () => void
}

export const useAuthStore = create<AuthState>()(
	persist(
		(set) => ({
			isLoggedIn: false,
			userInfo: null,
			bilibiliCookie: null,
			isLoading: false,
			error: null,

			setCookie: (cookieInput) => {
				let cookieMap: Record<string, string>
				if (typeof cookieInput === 'string') {
					const parsed = parseCookieToObject(cookieInput)
					cookieMap = parsed.isOk() ? parsed.value : {}
				} else {
					cookieMap = cookieInput
				}

				const isValidLogin =
					Object.keys(cookieMap).length > 0 &&
					!!(cookieMap.bili_jct || cookieMap.SESSDATA)

				const sec = getSecureCredentialStorage()
				if (sec) {
					if (Object.keys(cookieMap).length > 0) {
						sec
							.setSecret(BILIBILI_AUTH_SECRET_KEY, JSON.stringify(cookieMap))
							.catch(() => {})
					} else {
						sec.deleteSecret(BILIBILI_AUTH_SECRET_KEY).catch(() => {})
					}
				}

				set({
					bilibiliCookie: cookieMap,
					isLoggedIn: isValidLogin,
				})

				const provider = getDefaultCookieProvider()
				if (provider.setCookie) {
					provider.setCookie(cookieMap)
				}
			},

			setUserInfo: (userInfo) => {
				set({ userInfo, isLoggedIn: !!userInfo })
			},

			hydrateAuthSecret: async () => {
				const sec = getSecureCredentialStorage()
				if (!sec) return
				const state = useAuthStore.getState()

				if (state.bilibiliCookie && Object.keys(state.bilibiliCookie).length > 0) {
					await sec
						.setSecret(
							BILIBILI_AUTH_SECRET_KEY,
							JSON.stringify(state.bilibiliCookie),
						)
						.catch(() => {})
					const provider = getDefaultCookieProvider()
					provider.setCookie?.(state.bilibiliCookie)
					return
				}

				try {
					const raw = await sec.getSecret(BILIBILI_AUTH_SECRET_KEY)
					if (!raw) return
					const parsed = JSON.parse(raw) as Record<string, string>
					if (parsed && Object.keys(parsed).length > 0) {
						const provider = getDefaultCookieProvider()
						provider.setCookie?.(parsed)
						set({
							bilibiliCookie: parsed,
							isLoggedIn:
								state.isLoggedIn || !!(parsed.bili_jct || parsed.SESSDATA),
						})
					}
				} catch {}
			},

			fetchUserInfo: async () => {
				set({ isLoading: true, error: null })
				const res = await bilibiliApi.getUserInfo()
				if (res.isOk()) {
					set({
						userInfo: res.value,
						isLoggedIn: true,
						isLoading: false,
					})
					return
				}

				// Fallback to /x/web-interface/nav if myinfo failed
				try {
					const navRes = await bilibiliApi.getUserNavInfo()
					if (navRes.isOk() && navRes.value.isLogin) {
						set({
							userInfo: {
								mid: navRes.value.mid,
								name: navRes.value.uname,
								face: navRes.value.face,
								sign: '',
							},
							isLoggedIn: true,
							isLoading: false,
						})
						return
					}
				} catch {}

				set({
					isLoading: false,
					error: res.error.message,
				})
			},

			logout: () => {
				const sec = getSecureCredentialStorage()
				sec?.deleteSecret(BILIBILI_AUTH_SECRET_KEY).catch(() => {})

				set({
					isLoggedIn: false,
					userInfo: null,
					bilibiliCookie: null,
					error: null,
				})
				const provider = getDefaultCookieProvider()
				if (provider.setCookie) {
					provider.setCookie({})
				}
			},
		}),
		{
			name: 'bbplayer_auth_store',
			storage: createJSONStorage(() => getDefaultStateStorage()),
			partialize: (state) => ({
				isLoggedIn: state.isLoggedIn,
				userInfo: state.userInfo,
				// 启用安全凭据库后不再将敏感 Cookie 明文落盘到 SQLite
				bilibiliCookie: getSecureCredentialStorage()
					? null
					: state.bilibiliCookie,
			}),
			onRehydrateStorage: () => (state) => {
				if (!state) return
				if (state.bilibiliCookie) {
					const provider = getDefaultCookieProvider()
					if (provider.setCookie) {
						provider.setCookie(state.bilibiliCookie)
					}
				}
				const sec = getSecureCredentialStorage()
				if (sec) {
					const hadPlaintextCookie = Boolean(
						state.bilibiliCookie && Object.keys(state.bilibiliCookie).length > 0,
					)
					state
						.hydrateAuthSecret()
						.then(() => {
							if (hadPlaintextCookie) {
								// 迁移完成后重写脱敏记录，擦除 SQLite 中历史明文 Cookie
								useAuthStore.setState((prev) => ({
									isLoggedIn: prev.isLoggedIn,
								}))
							}
						})
						.catch(() => {})
				}
			},
		},
	),
)
