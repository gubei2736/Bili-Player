import React from 'react'
import { invoke } from '@tauri-apps/api/core'
import {
	FolderOpen,
	Sliders,
	HardDrive,
	AppWindow,
	Music,
	Sparkles,
	ExternalLink,
	Power,
	Globe,
} from 'lucide-react'
import { AudioQualitySettingsCard } from './AudioQualitySettingsCard'
import { LyricsSettingsCard } from './LyricsSettingsCard'
import { CacheSettingsCard } from './CacheSettingsCard'
import { ShortcutsSettingsView } from './ShortcutsSettingsView'
import { openExternalUrl } from '../../utils/openUrl'

export interface SettingsViewProps {
	customExportDir: string | null
	defaultDesktopPath: string
	onPickExportDir: () => void
	onResetExportDir: () => void
	closeAction: 'tray' | 'exit'
	onSetCloseAction: (action: 'tray' | 'exit') => void
}

export const SettingsView: React.FC<SettingsViewProps> = ({
	customExportDir,
	defaultDesktopPath,
	onPickExportDir,
	onResetExportDir,
	closeAction,
	onSetCloseAction,
}) => {
	const [autoStart, setAutoStart] = React.useState<boolean>(false)
	const [proxyMode, setProxyMode] = React.useState<'system' | 'custom' | 'none'>(() => {
		try {
			const saved = localStorage.getItem('bbplayer_network_proxy')
			if (saved) {
				const parsed = JSON.parse(saved)
				if (parsed.mode === 'system' || parsed.mode === 'custom' || parsed.mode === 'none') {
					return parsed.mode
				}
			}
		} catch {}
		return 'system'
	})
	const [customProxyUrl, setCustomProxyUrl] = React.useState<string>(() => {
		try {
			const saved = localStorage.getItem('bbplayer_network_proxy')
			if (saved) {
				return JSON.parse(saved).customUrl || 'http://127.0.0.1:7879'
			}
		} catch {}
		return 'http://127.0.0.1:7879'
	})
	const [proxyError, setProxyError] = React.useState<string | null>(null)
	const [proxySavedTip, setProxySavedTip] = React.useState(false)

	const applyProxyConfig = async (mode: 'system' | 'custom' | 'none', customUrl: string) => {
		setProxyError(null)
		try {
			await invoke('set_network_proxy_config', {
				mode,
				customUrl: mode === 'custom' ? customUrl.trim() : null,
			})
			localStorage.setItem(
				'bbplayer_network_proxy',
				JSON.stringify({ mode, customUrl: customUrl.trim() }),
			)
			setProxyMode(mode)
			setProxySavedTip(true)
			setTimeout(() => setProxySavedTip(false), 2000)
		} catch (err: any) {
			setProxyError(err?.message || String(err))
		}
	}

	React.useEffect(() => {
		invoke<boolean>('is_autostart_enabled')
			.then((enabled) => setAutoStart(!!enabled))
			.catch(() => setAutoStart(false))
	}, [])

	const handleToggleAutoStart = async () => {
		const nextVal = !autoStart
		try {
			await invoke('set_autostart_enabled', { enabled: nextVal })
			setAutoStart(nextVal)
		} catch (err) {
			console.error('Failed to update autostart setting:', err)
		}
	}

	return (
		<div className="space-y-6 w-full max-w-5xl pb-16 select-none animate-in fade-in duration-200">
			{/* Page Header */}
			<div className="border-b border-white/10 pb-4">
				<div className="flex items-center gap-2">
					<Sliders className="w-5 h-5 text-[#00AEEC]" />
					<h2 className="text-lg font-bold text-foreground">偏好设置</h2>
				</div>
				<p className="text-xs text-muted-foreground mt-1">
					个性化音质表现、歌词呈现、磁盘存储、窗口系统行为与全局快捷键
				</p>
			</div>

			{/* Section 1: 音频与歌词呈现 */}
			<div className="space-y-3">
				<div className="flex items-center gap-2 text-xs font-semibold text-foreground/90">
					<Sparkles className="w-4 h-4 text-primary" />
					<span>音频与歌词呈现</span>
				</div>
				<div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
					<AudioQualitySettingsCard />
					<LyricsSettingsCard />
				</div>
			</div>

			{/* Section 2: 存储与缓存管理 */}
			<div className="space-y-3">
				<div className="flex items-center gap-2 text-xs font-semibold text-foreground/90">
					<HardDrive className="w-4 h-4 text-[#00AEEC]" />
					<span>存储与缓存管理</span>
				</div>
				<div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
					{/* Export Directory Preference Card */}
					<div className="rounded-xl bg-white/5 p-4 border border-white/5 text-xs flex flex-col justify-between space-y-3">
						<div className="space-y-1">
							<div className="flex items-center justify-between">
								<p className="font-semibold text-foreground flex items-center gap-1.5">
									<FolderOpen className="w-4 h-4 text-[#00AEEC]" />
									<span>默认音频导出目录</span>
								</p>
							</div>
							<p className="text-[11px] text-muted-foreground">
								单曲导出为高保真 .m4a 时的本地默认保存路径
							</p>
						</div>

						<div className="space-y-2 pt-2 border-t border-white/5">
							<div
								className="w-full bg-black/30 border border-white/10 rounded-xl px-3 py-2 text-foreground font-mono text-[11px] truncate select-text"
								title={customExportDir || defaultDesktopPath || '默认系统桌面'}
							>
								{customExportDir || defaultDesktopPath || '默认系统桌面'}
							</div>
							<div className="flex items-center justify-end gap-2">
								<button
									onClick={onPickExportDir}
									className="px-3.5 py-1.5 bg-primary hover:bg-primary/90 text-primary-foreground font-medium rounded-xl text-xs whitespace-nowrap transition-colors shadow-sm"
								>
									更改目录
								</button>
								{customExportDir && (
									<button
										onClick={onResetExportDir}
										className="px-3 py-1.5 bg-white/5 hover:bg-white/10 text-muted-foreground hover:text-foreground rounded-xl text-xs whitespace-nowrap transition-colors"
										title="恢复为系统默认桌面路径"
									>
										重置默认
									</button>
								)}
							</div>
						</div>
					</div>

					{/* Cache & Storage Management Card */}
					<CacheSettingsCard />
				</div>
			</div>

			{/* Section 3: 窗口行为与关于 */}
			<div className="space-y-3">
				<div className="flex items-center gap-2 text-xs font-semibold text-foreground/90">
					<AppWindow className="w-4 h-4 text-purple-400" />
					<span>窗口系统行为与关于</span>
				</div>
				<div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
					{/* Window Close Behavior Card */}
					<div className="rounded-xl bg-white/5 p-4 border border-white/5 text-xs flex flex-col justify-between space-y-3">
						<div>
							<p className="font-semibold text-foreground">窗口关闭按钮行为</p>
							<p className="text-[11px] text-muted-foreground mt-0.5">
								点击主界面右上角关闭按钮时的默认系统动作
							</p>
						</div>
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
							<button
								onClick={() => {
									onSetCloseAction('tray')
									localStorage.setItem('bili_player_close_action', 'tray')
									localStorage.setItem('bbplayer_close_action', 'tray')
								}}
								className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition-all ${
									closeAction === 'tray'
										? 'bg-[#00AEEC]/15 border-[#00AEEC]/40 text-foreground shadow-sm'
										: 'bg-white/[0.02] border-white/5 text-muted-foreground hover:bg-white/5'
								}`}
							>
								<div
									className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0 ${
										closeAction === 'tray'
											? 'border-[#00AEEC]'
											: 'border-white/30'
									}`}
								>
									{closeAction === 'tray' && (
										<div className="w-1.5 h-1.5 rounded-full bg-[#00AEEC]" />
									)}
								</div>
								<p
									className={`font-semibold ${
										closeAction === 'tray' ? 'text-[#00AEEC]' : ''
									}`}
								>
									隐藏到系统托盘
								</p>
							</button>

							<button
								onClick={() => {
									onSetCloseAction('exit')
									localStorage.setItem('bili_player_close_action', 'exit')
									localStorage.setItem('bbplayer_close_action', 'exit')
								}}
								className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition-all ${
									closeAction === 'exit'
										? 'bg-[#00AEEC]/15 border-[#00AEEC]/40 text-foreground shadow-sm'
										: 'bg-white/[0.02] border-white/5 text-muted-foreground hover:bg-white/5'
								}`}
							>
								<div
									className={`w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0 ${
										closeAction === 'exit'
											? 'border-[#00AEEC]'
											: 'border-white/30'
									}`}
								>
									{closeAction === 'exit' && (
										<div className="w-1.5 h-1.5 rounded-full bg-[#00AEEC]" />
									)}
								</div>
								<p
									className={`font-semibold ${
										closeAction === 'exit' ? 'text-[#00AEEC]' : ''
									}`}
								>
									直接退出应用
								</p>
							</button>
						</div>
					</div>

					{/* Auto-Start Preference Card */}
					<div className="rounded-xl bg-white/5 p-4 border border-white/5 text-xs flex flex-col justify-between space-y-3">
						<div className="flex items-start justify-between gap-4">
							<div className="space-y-1">
								<p className="font-semibold text-foreground flex items-center gap-1.5">
									<Power className="w-4 h-4 text-[#00AEEC]" />
									<span>开机自启动</span>
								</p>
								<p className="text-[11px] text-muted-foreground leading-relaxed">
									开启后将在系统开机登录 Windows 时自动在后台静默启动 Bili Player
								</p>
							</div>
							<button
								type="button"
								role="switch"
								aria-checked={autoStart}
								onClick={handleToggleAutoStart}
								className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
									autoStart ? 'bg-[#00AEEC]' : 'bg-white/20'
								}`}
							>
								<span
									className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
										autoStart ? 'translate-x-4' : 'translate-x-0'
									}`}
								/>
							</button>
						</div>
						<div className="flex items-center justify-between pt-2 border-t border-white/5 text-[11px] text-muted-foreground">
							<span>系统启动服务</span>
							<span
								className={`font-medium ${
									autoStart ? 'text-emerald-400' : 'text-muted-foreground'
								}`}
							>
								{autoStart ? '已启用开机自启' : '未开启 (默认关闭)'}
							</span>
						</div>
					</div>

					{/* Network Proxy Policy Card */}
					<div className="rounded-xl bg-white/5 p-4 border border-white/5 text-xs flex flex-col justify-between space-y-3 lg:col-span-2">
						<div className="flex items-start justify-between gap-4">
							<div className="space-y-1">
								<p className="font-semibold text-foreground flex items-center gap-1.5">
									<Globe className="w-4 h-4 text-[#00AEEC]" />
									<span>网络代理策略</span>
									{proxySavedTip && (
										<span className="text-[10px] text-emerald-400 font-medium">已应用</span>
									)}
								</p>
								<p className="text-[11px] text-muted-foreground">
									默认跟随系统代理设置；如需使用固定本地代理（如 HTTP 127.0.0.1:7879）可切换为自定义代理
								</p>
							</div>
							<div className="flex items-center gap-1 p-1 rounded-xl bg-white/5 border border-white/5 shrink-0">
								{(
									[
										{ id: 'system', label: '跟随系统' },
										{ id: 'custom', label: '自定义代理' },
										{ id: 'none', label: '直连无代理' },
									] as const
								).map((opt) => (
									<button
										key={opt.id}
										type="button"
										onClick={() => applyProxyConfig(opt.id, customProxyUrl)}
										className={`px-2.5 py-1 text-[11px] rounded-lg transition-all ${
											proxyMode === opt.id
												? 'bg-[#00AEEC] text-white font-semibold'
												: 'text-muted-foreground hover:text-foreground'
										}`}
									>
										{opt.label}
									</button>
								))}
							</div>
						</div>
						{proxyMode === 'custom' && (
							<div className="flex items-center gap-2 pt-2 border-t border-white/5">
								<input
									type="text"
									value={customProxyUrl}
									onChange={(e) => setCustomProxyUrl(e.target.value)}
									placeholder="例如 http://127.0.0.1:7879"
									className="flex-1 bg-black/30 border border-white/10 rounded-xl px-3 py-1.5 text-xs font-mono text-foreground focus:outline-none focus:border-[#00AEEC]"
								/>
								<button
									type="button"
									onClick={() => applyProxyConfig('custom', customProxyUrl)}
									className="px-3.5 py-1.5 bg-primary hover:bg-primary/90 text-primary-foreground rounded-xl text-xs font-medium"
								>
									应用地址
								</button>
							</div>
						)}
						{proxyError && (
							<p className="text-[11px] text-rose-400">{proxyError}</p>
						)}
					</div>

					{/* About & Version Card */}
					<div className="rounded-xl bg-white/5 p-4 border border-white/5 text-xs flex flex-col justify-between space-y-3 lg:col-span-2">
						<div className="flex items-center gap-3">
							<div className="w-11 h-11 rounded-xl bg-gradient-to-tr from-[#00A1D6] to-[#00AEEC] flex items-center justify-center text-white shadow-md shrink-0">
								<Music className="w-6 h-6 fill-white" />
							</div>
							<div>
								<div className="flex items-center gap-2">
									<span className="font-bold text-foreground text-sm">
										Bili Player
									</span>
									<span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-primary/20 text-primary font-semibold border border-primary/30">
										v1.1.5
									</span>
								</div>
								<p className="text-[11px] text-muted-foreground mt-0.5">
									基于 Bilibili 音视频生态的沉浸式桌面播放器
								</p>
							</div>
						</div>

						<div className="flex items-center justify-between pt-2 border-t border-white/5 text-[11px] text-muted-foreground">
							<span>Windows x64 · Tauri 2.0 原生架构</span>
							<button
								onClick={() =>
									openExternalUrl('https://github.com/gubei2736/Bili-Player')
								}
								className="text-emerald-400 hover:text-emerald-300 font-medium hover:underline inline-flex items-center gap-1 transition-colors cursor-pointer"
								title="前往 GitHub 仓库查看最新版本"
							>
								<span>查看最新版本</span>
								<ExternalLink className="w-3 h-3" />
							</button>
						</div>
					</div>
				</div>
			</div>

			{/* Section 4: 全局快捷键 */}
			<ShortcutsSettingsView />
		</div>
	)
}
