import React, { useState, useEffect, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import {
	X,
	RefreshCw,
	CheckCircle2,
	Loader2,
	AlertCircle,
	KeyRound,
	ChevronDown,
	ChevronUp,
} from 'lucide-react'
import QRCode from 'qrcode'
import {
	neteaseAuthApi,
	qqMusicAuthApi,
	useExternalMusicStore,
	type ExternalAccountInfo,
	type ExternalMusicPlatform,
} from '@bbplayer/shared-core'

export interface ThirdPartyQrLoginModalProps {
	isOpen: boolean
	platform: ExternalMusicPlatform
	onClose: () => void
	onLoginSuccess?: (account: ExternalAccountInfo) => void
}

const PLATFORM_META: Record<
	ExternalMusicPlatform,
	{
		name: string
		scanHint: string
		accentClass: string
		cookieHint: string
	}
> = {
	netease: {
		name: '网易云音乐',
		scanHint: '请使用网易云音乐 App 扫码登录',
		accentClass: 'text-rose-400',
		cookieHint: '请从 music.163.com 浏览器请求头复制包含 MUSIC_U=... 的 Cookie 字符串',
	},
	qqmusic: {
		name: 'QQ 音乐',
		scanHint: '请使用手机 QQ 扫码登录 QQ 音乐',
		accentClass: 'text-emerald-400',
		cookieHint: '请从 y.qq.com 浏览器请求头复制包含 uin 与 qm_keyst / qqmusic_key 的 Cookie',
	},
}

export const ThirdPartyQrLoginModal: React.FC<ThirdPartyQrLoginModalProps> = ({
	isOpen,
	platform,
	onClose,
	onLoginSuccess,
}) => {
	const setAccount = useExternalMusicStore((s) => s.setAccount)

	const [qrDataUrl, setQrDataUrl] = useState('')
	const [statusText, setStatusText] = useState('')
	const [scannedNick, setScannedNick] = useState<string | null>(null)
	const [scannedAvatar, setScannedAvatar] = useState<string | null>(null)
	const [isLoading, setIsLoading] = useState(false)
	const [isExpired, setIsExpired] = useState(false)
	const [isSuccess, setIsSuccess] = useState(false)
	const [errorMsg, setErrorMsg] = useState<string | null>(null)

	// 备用手动粘贴 Cookie 通道（应对第三方风控）
	const [showManualCookie, setShowManualCookie] = useState(false)
	const [manualCookie, setManualCookie] = useState('')
	const [manualSubmitting, setManualSubmitting] = useState(false)

	const pollSessionRef = useRef<{
		unikey?: string
		qrsig?: string
		ptqrtoken?: number
	} | null>(null)
	const [sessionSeq, setSessionSeq] = useState(0)

	const isPollingRef = useRef(false)
	const onCloseRef = useRef(onClose)
	onCloseRef.current = onClose
	const onLoginSuccessRef = useRef(onLoginSuccess)
	onLoginSuccessRef.current = onLoginSuccess

	const meta = PLATFORM_META[platform]

	const loadQrCode = useCallback(async () => {
		setIsLoading(true)
		setIsExpired(false)
		setIsSuccess(false)
		setErrorMsg(null)
		setScannedNick(null)
		setScannedAvatar(null)
		setQrDataUrl('')
		pollSessionRef.current = null
		setStatusText('正在生成登录二维码...')

		try {
			if (platform === 'netease') {
				const res = await neteaseAuthApi.createQrKey()
				if (res.isErr()) {
					throw res.error
				}
				const dataUrl = await QRCode.toDataURL(res.value.qrUrl, {
					width: 220,
					margin: 1,
					color: { dark: '#111827', light: '#ffffff' },
				})
				setQrDataUrl(dataUrl)
				pollSessionRef.current = { unikey: res.value.unikey }
				setSessionSeq((n) => n + 1)
				setStatusText(PLATFORM_META.netease.scanHint)
			} else {
				const res = await qqMusicAuthApi.createQrCode()
				if (res.isErr()) {
					throw res.error
				}
				setQrDataUrl(res.value.qrDataUrl)
				pollSessionRef.current = {
					qrsig: res.value.qrsig,
					ptqrtoken: res.value.ptqrtoken,
				}
				setSessionSeq((n) => n + 1)
				setStatusText(PLATFORM_META.qqmusic.scanHint)
			}
		} catch (err: any) {
			setErrorMsg(err?.message || '获取二维码失败，请点击刷新重试')
			setStatusText('二维码获取失败')
		} finally {
			setIsLoading(false)
		}
	}, [platform])

	useEffect(() => {
		if (isOpen) {
			setShowManualCookie(false)
			setManualCookie('')
			loadQrCode()
		} else {
			pollSessionRef.current = null
			setIsSuccess(false)
		}
	}, [isOpen, platform, loadQrCode])

	useEffect(() => {
		if (!isOpen || isSuccess || isExpired || !pollSessionRef.current) return

		let cancelled = false
		const timer = setInterval(async () => {
			const session = pollSessionRef.current
			if (!session || isPollingRef.current || cancelled) return
			isPollingRef.current = true

			try {
				if (platform === 'netease' && session.unikey) {
					const pollRes = await neteaseAuthApi.pollQrStatus(session.unikey)
					if (cancelled) return
					if (pollRes.isErr()) {
						setErrorMsg(pollRes.error.message)
						return
					}
					const val = pollRes.value
					if (val.status === 'waiting') {
						setStatusText(val.message)
					} else if (val.status === 'scanned') {
						setStatusText(val.message)
						if (val.nickname) setScannedNick(val.nickname)
						if (val.avatarUrl) setScannedAvatar(val.avatarUrl)
					} else if (val.status === 'expired') {
						cancelled = true
						clearInterval(timer)
						setIsExpired(true)
						setStatusText(val.message)
					} else if (val.status === 'success' && val.cookie) {
						cancelled = true
						clearInterval(timer)
						setStatusText('扫码已确认，正在获取账号资料...')
						const profileRes = await neteaseAuthApi.getAccountProfile(val.cookie)
						if (profileRes.isErr()) {
							setErrorMsg(profileRes.error.message)
							setIsExpired(true)
							return
						}
						setAccount('netease', profileRes.value)
						setIsSuccess(true)
						setStatusText(`欢迎回来，${profileRes.value.nickname}`)
						onLoginSuccessRef.current?.(profileRes.value)
						setTimeout(() => onCloseRef.current(), 700)
					}
				} else if (
					platform === 'qqmusic' &&
					session.qrsig &&
					session.ptqrtoken !== undefined
				) {
					const pollRes = await qqMusicAuthApi.pollQrStatus(
						session.qrsig,
						session.ptqrtoken,
					)
					if (cancelled) return
					if (pollRes.isErr()) {
						cancelled = true
						clearInterval(timer)
						setErrorMsg(pollRes.error.message)
						setIsExpired(true)
						return
					}
					const val = pollRes.value
					if (val.status === 'waiting') {
						setStatusText(val.message)
					} else if (val.status === 'scanned') {
						setStatusText(val.message)
						if (val.nickname) setScannedNick(val.nickname)
					} else if (val.status === 'expired') {
						cancelled = true
						clearInterval(timer)
						setIsExpired(true)
						setStatusText(val.message)
					} else if (val.status === 'success' && val.account) {
						cancelled = true
						clearInterval(timer)
						setAccount('qqmusic', val.account)
						setIsSuccess(true)
						setStatusText(`欢迎回来，${val.account.nickname}`)
						onLoginSuccessRef.current?.(val.account)
						setTimeout(() => onCloseRef.current(), 700)
					}
				}
			} finally {
				isPollingRef.current = false
			}
		}, 2000)

		return () => {
			cancelled = true
			clearInterval(timer)
		}
	}, [isOpen, platform, isSuccess, isExpired, sessionSeq, setAccount])

	const handleManualCookieSubmit = async () => {
		const raw = manualCookie.trim()
		if (!raw) return
		setManualSubmitting(true)
		setErrorMsg(null)
		try {
			if (platform === 'netease') {
				const profileRes = await neteaseAuthApi.getAccountProfile(raw)
				if (profileRes.isErr()) {
					throw profileRes.error
				}
				setAccount('netease', profileRes.value)
				setIsSuccess(true)
				setStatusText(`欢迎回来，${profileRes.value.nickname}`)
				onLoginSuccessRef.current?.(profileRes.value)
				setTimeout(() => onCloseRef.current(), 600)
			} else {
				const account = qqMusicAuthApi.buildAccountFromManualCookie(raw)
				const verifyRes = await qqMusicAuthApi.getUserPlaylists(account)
				if (verifyRes.isErr()) {
					throw verifyRes.error
				}
				const finalAccount: ExternalAccountInfo = {
					...account,
					nickname: verifyRes.value.profileUpdate?.nickname || account.nickname,
					avatarUrl: verifyRes.value.profileUpdate?.avatarUrl || account.avatarUrl,
				}
				setAccount('qqmusic', finalAccount)
				setIsSuccess(true)
				setStatusText(`欢迎回来，${finalAccount.nickname}`)
				onLoginSuccessRef.current?.(finalAccount)
				setTimeout(() => onCloseRef.current(), 600)
			}
		} catch (err: any) {
			setErrorMsg(err?.message || 'Cookie 验证失败，请检查内容是否完整有效')
		} finally {
			setManualSubmitting(false)
		}
	}

	if (!isOpen) return null

	return createPortal(
		<div className="fixed inset-0 z-[1005] flex items-center justify-center p-4 bg-black/65 backdrop-blur-md select-none">
			<div className="relative w-full max-w-sm p-6 rounded-2xl bg-[#0d121f]/95 border border-white/10 shadow-2xl flex flex-col items-center">
				<button
					type="button"
					onClick={onClose}
					className="absolute top-4 right-4 p-1.5 rounded-full hover:bg-white/10 text-muted-foreground hover:text-foreground transition-colors"
				>
					<X className="w-4 h-4" />
				</button>

				<h3 className="text-sm font-bold text-foreground mb-1">
					扫码登录 <span className={meta.accentClass}>{meta.name}</span>
				</h3>
				<p className="text-[11px] text-muted-foreground mb-4">
					登录后可同步账号全部歌单并按需绑定 B 站高保真音源
				</p>

				<div className="w-48 h-48 rounded-xl bg-white p-2.5 flex items-center justify-center shadow-inner relative overflow-hidden">
					{isSuccess ? (
						<div className="flex flex-col items-center gap-2 text-emerald-500">
							<CheckCircle2 className="w-12 h-12" />
							<span className="text-xs font-semibold">登录成功</span>
						</div>
					) : isLoading ? (
						<div className="flex flex-col items-center gap-2 text-zinc-500">
							<Loader2 className="w-7 h-7 animate-spin" />
							<span className="text-[11px]">生成二维码中...</span>
						</div>
					) : qrDataUrl ? (
						<>
							<img
								src={qrDataUrl}
								alt={`${meta.name}登录二维码`}
								className={`w-full h-full object-contain transition-opacity ${
									isExpired ? 'opacity-20 blur-[1px]' : ''
								}`}
							/>
							{isExpired && (
								<button
									type="button"
									onClick={loadQrCode}
									className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-black/50 text-white text-xs font-semibold hover:bg-black/60 transition-colors"
								>
									<RefreshCw className="w-6 h-6" />
									<span>点击刷新二维码</span>
								</button>
							)}
						</>
					) : (
						<button
							type="button"
							onClick={loadQrCode}
							className="flex flex-col items-center gap-1.5 text-zinc-600 hover:text-zinc-900 text-xs font-medium"
						>
							<RefreshCw className="w-6 h-6" />
							<span>点击重新获取</span>
						</button>
					)}
				</div>

				{scannedNick && !isSuccess && (
					<div className="mt-3 flex items-center gap-2 px-3 py-1 rounded-full bg-white/5 border border-white/10 text-[11px] text-foreground">
						{scannedAvatar && (
							<img
								src={scannedAvatar}
								alt=""
								referrerPolicy="no-referrer"
								className="w-4 h-4 rounded-full object-cover"
							/>
						)}
						<span>已识别账号：{scannedNick}</span>
					</div>
				)}

				<p className="mt-3 text-xs text-muted-foreground text-center min-h-[18px]">
					{statusText}
				</p>

				{errorMsg && (
					<div className="mt-2.5 w-full flex items-start gap-2 p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-[11px] text-rose-300">
						<AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
						<span className="leading-relaxed">{errorMsg}</span>
					</div>
				)}

				<div className="mt-3 flex items-center gap-3">
					<button
						type="button"
						onClick={loadQrCode}
						disabled={isLoading}
						className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-foreground transition-colors disabled:opacity-50"
					>
						<RefreshCw className={`w-3 h-3 ${isLoading ? 'animate-spin' : ''}`} />
						<span>刷新二维码</span>
					</button>
				</div>

				{/* 备用 Cookie 手动导入 */}
				<div className="mt-4 w-full pt-3 border-t border-white/5">
					<button
						type="button"
						onClick={() => setShowManualCookie((prev) => !prev)}
						className="w-full flex items-center justify-between text-[11px] text-muted-foreground hover:text-foreground transition-colors"
					>
						<span className="flex items-center gap-1.5">
							<KeyRound className="w-3.5 h-3.5" />
							<span>扫码受限时，使用网页 Cookie 登录</span>
						</span>
						{showManualCookie ? (
							<ChevronUp className="w-3.5 h-3.5" />
						) : (
							<ChevronDown className="w-3.5 h-3.5" />
						)}
					</button>

					{showManualCookie && (
						<div className="mt-2.5 space-y-2">
							<p className="text-[10px] text-muted-foreground leading-relaxed">
								{meta.cookieHint}
							</p>
							<textarea
								value={manualCookie}
								onChange={(e) => setManualCookie(e.target.value)}
								rows={3}
								placeholder="粘贴完整 Cookie 字符串..."
								className="w-full p-2.5 rounded-xl bg-black/40 border border-white/10 focus:border-primary/50 text-[11px] font-mono text-foreground outline-none resize-none select-text"
							/>
							<button
								type="button"
								onClick={handleManualCookieSubmit}
								disabled={!manualCookie.trim() || manualSubmitting}
								className="w-full py-1.5 rounded-xl bg-primary hover:bg-primary/90 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
							>
								{manualSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
								<span>{manualSubmitting ? '验证中...' : '验证并登录'}</span>
							</button>
						</div>
					)}
				</div>
			</div>
		</div>,
		document.body,
	)
}
