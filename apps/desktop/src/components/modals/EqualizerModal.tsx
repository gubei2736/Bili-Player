import React, { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import {
	X,
	SlidersHorizontal,
	Sparkles,
	Headphones,
	Volume2,
	Compass,
	RotateCcw,
	Info,
	Check,
	Shuffle,
	AudioWaveform,
	Plus,
	Trash2,
	Bookmark,
	Flame,
	Disc3,
	Moon,
} from 'lucide-react'
import {
	EQ_FREQUENCIES,
	EQ_FREQ_LABELS,
	EQ_PRESETS,
	SOUND_FLAVOR_SCENES,
	REVERB_SPACE_OPTIONS,
	getEqualizerSettings,
	saveEqualizerSettings,
	DEFAULT_EQ_SETTINGS,
	getCustomPresets,
	saveCustomPreset,
	deleteCustomPreset,
	isAnyAudioFxActive,
	MAX_CUSTOM_PRESETS,
	type EqualizerSettings,
	type EQPreset,
	type SpatialDeviceType,
	type SpatialHeadphoneMode,
	type ReverbSpaceType,
	type SoundFlavorScene,
} from '../../audio/equalizerSettings'
import { desktopAudioEngine } from '../../audio/DesktopAudioEngine'

export interface EqualizerModalProps {
	isOpen: boolean
	onClose: () => void
}

export const EqualizerModal: React.FC<EqualizerModalProps> = ({
	isOpen,
	onClose,
}) => {
	const [settings, setSettings] = useState<EqualizerSettings>(() =>
		getEqualizerSettings(),
	)
	const [customPresets, setCustomPresets] = useState<EQPreset[]>(() =>
		getCustomPresets(),
	)
	const [isCreatingPreset, setIsCreatingPreset] = useState(false)
	const [presetNameInput, setPresetNameInput] = useState('')
	const [saveError, setSaveError] = useState<string | null>(null)

	useEffect(() => {
		if (isOpen) {
			setSettings(getEqualizerSettings())
			setCustomPresets(getCustomPresets())
			setIsCreatingPreset(false)
			setPresetNameInput('')
			setSaveError(null)
		}
	}, [isOpen])

	if (!isOpen) return null

	const updateSettings = (newSettings: EqualizerSettings) => {
		setSettings(newSettings)
		saveEqualizerSettings(newSettings)
		desktopAudioEngine.updateEqualizer(newSettings)
	}

	const handleApplyFlavorScene = (scene: SoundFlavorScene) => {
		updateSettings({
			...settings,
			...scene.patch,
			gains: scene.patch.gains ? [...scene.patch.gains] : [...settings.gains],
		})
	}

	const handlePsychoBassChange = (val: number) => {
		updateSettings({
			...settings,
			activeFlavorId: 'custom',
			psychoBass: Math.max(0, Math.min(1, val)),
		})
	}

	const handleTubeWarmthChange = (val: number) => {
		updateSettings({
			...settings,
			activeFlavorId: 'custom',
			tubeWarmth: Math.max(0, Math.min(1, val)),
		})
	}

	const handleReverbMixChange = (val: number) => {
		updateSettings({
			...settings,
			activeFlavorId: 'custom',
			reverbMix: Math.max(0, Math.min(1, val)),
		})
	}

	const handleReverbSpaceChange = (space: ReverbSpaceType) => {
		updateSettings({
			...settings,
			activeFlavorId: 'custom',
			reverbSpace: space,
			// 若当前包裹度为 0，切换空间模型时自动赋予 22% 舒适空间感立即出声体验
			reverbMix: settings.reverbMix < 0.02 ? 0.22 : settings.reverbMix,
		})
	}

	const handleDynamicLoudnessToggle = () => {
		updateSettings({
			...settings,
			activeFlavorId: 'custom',
			dynamicLoudnessEnabled: !settings.dynamicLoudnessEnabled,
		})
	}

	const handleMasterToggle = () => {
		updateSettings({
			...settings,
			enabled: !settings.enabled,
		})
	}

	const handleSelectPreset = (preset: EQPreset) => {
		updateSettings({
			...settings,
			activeFlavorId: 'custom',
			enabled: true,
			presetId: preset.id,
			gains: [...preset.gains],
		})
	}

	const handleStartCreatePreset = () => {
		if (customPresets.length >= MAX_CUSTOM_PRESETS) {
			setSaveError(`自定义预设已达上限 (至多 ${MAX_CUSTOM_PRESETS} 条)，请先删除已有预设`)
			return
		}
		setSaveError(null)
		setPresetNameInput(`自定义预设 ${customPresets.length + 1}`)
		setIsCreatingPreset(true)
	}

	const handleConfirmSavePreset = () => {
		const res = saveCustomPreset(presetNameInput, settings.gains)
		if (!res.success || !res.preset) {
			setSaveError(res.message || '保存失败')
			return
		}
		const updatedList = getCustomPresets()
		setCustomPresets(updatedList)
		setIsCreatingPreset(false)
		setPresetNameInput('')
		setSaveError(null)
		updateSettings({
			...settings,
			enabled: true,
			presetId: res.preset.id,
			gains: [...res.preset.gains],
		})
	}

	const handleDeletePreset = (e: React.MouseEvent, presetId: string) => {
		e.stopPropagation()
		deleteCustomPreset(presetId)
		const updatedList = getCustomPresets()
		setCustomPresets(updatedList)
		if (settings.presetId === presetId) {
			updateSettings({
				...settings,
				presetId: 'flat',
				gains: [...EQ_PRESETS[0]!.gains],
			})
		}
	}

	const handleGainChange = (bandIndex: number, val: number) => {
		const newGains = [...settings.gains]
		newGains[bandIndex] = Math.max(-12, Math.min(12, val))
		updateSettings({
			...settings,
			activeFlavorId: 'custom',
			enabled: true,
			presetId: 'custom',
			gains: newGains,
		})
	}

	const handleResetBand = (bandIndex: number) => {
		handleGainChange(bandIndex, 0)
	}

	const handleVocalEnhancerToggle = () => {
		updateSettings({
			...settings,
			activeFlavorId: 'custom',
			vocalEnhancerEnabled: !settings.vocalEnhancerEnabled,
		})
	}

	const handleVocalIntensityChange = (val: number) => {
		updateSettings({
			...settings,
			activeFlavorId: 'custom',
			vocalEnhancerEnabled: true,
			vocalEnhancerIntensity: Math.max(1.5, Math.min(5.5, val)),
		})
	}

	const handleCrossfeedToggle = () => {
		updateSettings({
			...settings,
			crossfeedEnabled: !settings.crossfeedEnabled,
		})
	}

	const handleSpatialToggle = () => {
		updateSettings({
			...settings,
			spatialSurroundEnabled: !settings.spatialSurroundEnabled,
		})
	}

	const handleDeviceTypeChange = (type: SpatialDeviceType) => {
		updateSettings({
			...settings,
			spatialSurroundEnabled: true,
			spatialDeviceType: type,
		})
	}

	const handleHeadphoneModeChange = (mode: SpatialHeadphoneMode) => {
		updateSettings({
			...settings,
			spatialSurroundEnabled: true,
			spatialHeadphoneMode: mode,
		})
	}

	const handle8dSpeedChange = (val: number) => {
		updateSettings({
			...settings,
			spatial8dSpeed: Math.max(5, Math.min(30, val)),
		})
	}

	const handleSpeakerWideningChange = (val: number) => {
		updateSettings({
			...settings,
			spatialSpeakerWidening: Math.max(0, Math.min(1, val)),
		})
	}

	const handleSpeakerCrossDelayChange = (val: number) => {
		updateSettings({
			...settings,
			spatialSpeakerCrossDelay: Math.max(0, Math.min(1, val)),
		})
	}

	const handleCrossfadeToggle = () => {
		updateSettings({
			...settings,
			crossfadeEnabled: !settings.crossfadeEnabled,
		})
	}

	const handleCrossfadeDurationChange = (duration: number) => {
		updateSettings({
			...settings,
			crossfadeDuration: Math.max(0.3, Math.min(3.5, duration)),
		})
	}

	const handleResetAll = () => {
		updateSettings({
			...DEFAULT_EQ_SETTINGS,
		})
	}

	const allPresets = [...EQ_PRESETS, ...customPresets]
	const activePreset =
		allPresets.find((p) => p.id === settings.presetId) ||
		(settings.presetId === 'custom'
			? {
					id: 'custom',
					name: '自定义 (微调中)',
					gains: settings.gains,
					desc: '自由微调每个频段增益',
				}
			: EQ_PRESETS[0])

	const isHeadphoneSpatialTakingOverCrossfeed = Boolean(
		settings.spatialSurroundEnabled &&
			(settings.spatialDeviceType || 'headphone') === 'headphone',
	)
	const anyFxOn = isAnyAudioFxActive(settings)

	return createPortal(
		<div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/60 backdrop-blur-md animate-in fade-in duration-200">
			<div className="absolute inset-0" onClick={onClose} />

			<div
				className="relative z-10 w-full max-w-2xl max-h-[92vh] flex flex-col rounded-2xl bg-[#1e1e24]/95 border border-white/10 shadow-2xl text-foreground overflow-hidden"
				onClick={(e) => e.stopPropagation()}
			>
				{/* 1. Header Bar */}
				<div className="flex items-center justify-between px-6 py-4 border-b border-white/10 bg-white/[0.02]">
					<div className="flex items-center gap-3">
						<div className="p-2 rounded-xl bg-[#00AEEC]/15 text-[#00AEEC]">
							<SlidersHorizontal className="w-5 h-5" />
						</div>
						<div>
							<h2 className="text-base font-semibold text-white flex items-center gap-2">
								听感调音台与 DSP 声场
								<span
									className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${
										anyFxOn
											? 'bg-[#00AEEC]/15 border-[#00AEEC]/40 text-[#00AEEC]'
											: 'bg-white/10 border-white/10 text-muted-foreground'
									}`}
								>
									{anyFxOn ? '听感引擎已激活' : '纯净直通'}
								</span>
							</h2>
							<p className="text-xs text-muted-foreground mt-0.5">
								心理声学虚拟低音 · 4x 过采样胆机偶次谐波 · 真脉冲卷积混响 · M/S 人声润泽
							</p>
						</div>
					</div>

					<div className="flex items-center gap-2.5">
						<button
							onClick={onClose}
							className="p-1.5 rounded-lg text-muted-foreground hover:text-white hover:bg-white/10 transition-colors"
						>
							<X className="w-5 h-5" />
						</button>
					</div>
				</div>

				{/* 2. Scrollable Content Area */}
				<div className="flex-1 overflow-y-auto px-6 py-4 space-y-5 custom-scrollbar select-none">
					{/* Section A: 心理声学听感调音台 (一键氛围场景 + 3 大核心染色控制) */}
					<div className="p-4 rounded-xl bg-gradient-to-br from-[#00AEEC]/10 via-white/[0.02] to-amber-500/[0.06] border border-white/10 space-y-4">
						<div className="flex items-center justify-between">
							<span className="text-xs font-semibold text-white flex items-center gap-1.5">
								<Flame className="w-3.5 h-3.5 text-[#00AEEC]" />
								<span>一键听感氛围场景</span>
							</span>
							<span className="text-[11px] text-[#00AEEC]">
								{settings.activeFlavorId === 'custom'
									? '当前: 自定义微调'
									: `当前: ${
											SOUND_FLAVOR_SCENES.find((s) => s.id === settings.activeFlavorId)
												?.name || '原汁原味'
										}`}
							</span>
						</div>

						{/* 6 套听感场景卡片 */}
						<div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
							{SOUND_FLAVOR_SCENES.map((scene) => {
								const isSelected = settings.activeFlavorId === scene.id
								return (
									<button
										key={scene.id}
										type="button"
										onClick={() => handleApplyFlavorScene(scene)}
										className={`p-2.5 rounded-xl border text-left transition-all ${
											isSelected
												? 'bg-[#00AEEC]/18 border-[#00AEEC]/60 text-white shadow-[0_2px_12px_rgba(0,174,236,0.2)]'
												: 'bg-black/25 border-white/5 text-muted-foreground hover:text-white hover:bg-white/[0.05]'
										}`}
									>
										<div className="flex items-center justify-between mb-0.5">
											<span className="text-xs font-semibold text-white truncate">
												{scene.name}
											</span>
											{isSelected && (
												<Check className="w-3.5 h-3.5 text-[#00AEEC] shrink-0" />
											)}
										</div>
										<p className="text-[10px] text-muted-foreground/90 truncate">
											{scene.subtitle}
										</p>
									</button>
								)
							})}
						</div>

						{/* 3 大心理声学听感推子 */}
						<div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-white/10">
							{/* 1. 低音弹性 (虚拟重低音) */}
							<div
								onDoubleClick={() => handlePsychoBassChange(0)}
								className="p-3 rounded-xl bg-black/25 border border-white/5 space-y-1.5"
								title="双击重置为 0%"
							>
								<div className="flex items-center justify-between">
									<span className="text-xs font-semibold text-white">
										低音弹性
									</span>
									<span className="text-xs font-mono font-semibold text-[#00AEEC]">
										{Math.round((settings.psychoBass || 0) * 100)}%
									</span>
								</div>
								<p className="text-[10px] text-muted-foreground leading-snug">
									次低频倍频泛音脑补，紧致下潜不轰头
								</p>
								<input
									type="range"
									min="0"
									max="1"
									step="0.02"
									value={settings.psychoBass || 0}
									onChange={(e) =>
										handlePsychoBassChange(parseFloat(e.target.value))
									}
									className="w-full h-1 bg-white/20 rounded-lg appearance-none cursor-pointer"
									style={{ accentColor: '#00AEEC' }}
								/>
							</div>

							{/* 2. 胆机暖度 (偶次谐波) */}
							<div
								onDoubleClick={() => handleTubeWarmthChange(0)}
								className="p-3 rounded-xl bg-black/25 border border-white/5 space-y-1.5"
								title="双击重置为 0%"
							>
								<div className="flex items-center justify-between">
									<span className="text-xs font-semibold text-white">
										胆机暖度
									</span>
									<span className="text-xs font-mono font-semibold text-amber-400">
										{Math.round((settings.tubeWarmth || 0) * 100)}%
									</span>
								</div>
								<p className="text-[10px] text-muted-foreground leading-snug">
									4x 过采样电子管偶次谐波，温润醇厚
								</p>
								<input
									type="range"
									min="0"
									max="1"
									step="0.02"
									value={settings.tubeWarmth || 0}
									onChange={(e) =>
										handleTubeWarmthChange(parseFloat(e.target.value))
									}
									className="w-full h-1 bg-white/20 rounded-lg appearance-none cursor-pointer"
									style={{ accentColor: '#f59e0b' }}
								/>
							</div>

							{/* 3. 空间包裹度 (真卷积混响) */}
							<div
								onDoubleClick={() => handleReverbMixChange(0)}
								className="p-3 rounded-xl bg-black/25 border border-white/5 space-y-1.5"
								title="双击重置为 0%"
							>
								<div className="flex items-center justify-between">
									<span className="text-xs font-semibold text-white">
										空间包裹度
									</span>
									<span className="text-xs font-mono font-semibold text-sky-400">
										{Math.round((settings.reverbMix || 0) * 100)}%
									</span>
								</div>
								<p className="text-[10px] text-muted-foreground leading-snug">
									立体声脉冲卷积混响，绵密空气包围
								</p>
								<input
									type="range"
									min="0"
									max="1"
									step="0.02"
									value={settings.reverbMix || 0}
									onChange={(e) =>
										handleReverbMixChange(parseFloat(e.target.value))
									}
									className="w-full h-1 bg-white/20 rounded-lg appearance-none cursor-pointer"
									style={{ accentColor: '#38bdf8' }}
								/>
							</div>
						</div>

						{/* 卷积混响空间声学模型切换条 */}
						<div className="flex flex-wrap items-center justify-between gap-2 pt-1">
							<span className="text-[11px] text-muted-foreground flex items-center gap-1.5">
								<Disc3 className="w-3.5 h-3.5 text-sky-400" />
								<span>空间声学模型：</span>
							</span>
							<div className="flex flex-wrap items-center gap-1.5">
								{REVERB_SPACE_OPTIONS.map((sp) => {
									const isCurrentSpace =
										(settings.reverbSpace || 'studio') === sp.id
									return (
										<button
											key={sp.id}
											type="button"
											title={sp.desc}
											onClick={() => handleReverbSpaceChange(sp.id)}
											className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-all ${
												isCurrentSpace && (settings.reverbMix || 0) > 0.01
													? 'bg-sky-500/20 border-sky-400/50 text-sky-300 shadow-sm'
													: isCurrentSpace
														? 'bg-white/10 border-white/20 text-white'
														: 'bg-black/25 border-white/5 text-muted-foreground hover:text-white'
											}`}
										>
											{sp.name}
										</button>
									)
								})}
							</div>
						</div>
					</div>

					{/* Section B: 3 大耐听度与人声听感专项卡片 */}
					<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
						{/* Feature 1: M/S Vocal Presence & De-Harshness */}
						<div
							onClick={handleVocalEnhancerToggle}
							className={`relative p-3.5 rounded-xl border transition-all cursor-pointer select-none flex flex-col justify-between ${
								settings.vocalEnhancerEnabled
									? 'bg-[#00AEEC]/10 border-[#00AEEC]/40 shadow-[0_2px_12px_rgba(0,174,236,0.15)]'
									: 'bg-white/[0.02] border-white/10 hover:border-white/20'
							}`}
						>
							<div>
								<div className="flex items-center justify-between mb-1.5">
									<div className="flex items-center gap-2">
										<div
											className={`p-1.5 rounded-lg ${
												settings.vocalEnhancerEnabled
													? 'bg-[#00AEEC] text-white'
													: 'bg-white/10 text-muted-foreground'
											}`}
										>
											<Sparkles className="w-3.5 h-3.5" />
										</div>
										<h4 className="text-xs font-semibold text-white">
											M/S 人声润泽
										</h4>
									</div>
									<div
										className={`w-8 h-4.5 rounded-full transition-colors relative flex items-center p-0.5 ${
											settings.vocalEnhancerEnabled
												? 'bg-[#00AEEC]'
												: 'bg-white/20'
										}`}
									>
										<div
											className={`w-3.5 h-3.5 rounded-full bg-white shadow-sm transition-transform ${
												settings.vocalEnhancerEnabled
													? 'translate-x-3.5'
													: 'translate-x-0'
											}`}
										/>
									</div>
								</div>
								<p className="text-[10px] text-muted-foreground/90 leading-relaxed">
									仅提亮中置主唱与 12.5kHz 呼吸感，精准柔化 6.4kHz 刺耳齿音，伴奏自动微让位。
								</p>
							</div>

							{settings.vocalEnhancerEnabled && (
								<div
									onClick={(e) => e.stopPropagation()}
									className="pt-2 mt-2 border-t border-white/10 space-y-1"
								>
									<div className="flex items-center justify-between text-[10px]">
										<span className="text-muted-foreground">贴耳润泽度</span>
										<span className="font-mono text-[#00AEEC]">
											{(settings.vocalEnhancerIntensity || 3.5).toFixed(1)}
										</span>
									</div>
									<input
										type="range"
										min="1.5"
										max="5.5"
										step="0.2"
										value={settings.vocalEnhancerIntensity || 3.5}
										onChange={(e) =>
											handleVocalIntensityChange(parseFloat(e.target.value))
										}
										className="w-full h-1 bg-white/20 rounded-lg appearance-none cursor-pointer"
										style={{ accentColor: '#00AEEC' }}
									/>
								</div>
							)}
						</div>

						{/* Feature 2: Dynamic Loudness Contour (Fletcher-Munson) */}
						<div
							onClick={handleDynamicLoudnessToggle}
							className={`relative p-3.5 rounded-xl border transition-all cursor-pointer select-none flex flex-col justify-between ${
								settings.dynamicLoudnessEnabled
									? 'bg-[#00AEEC]/10 border-[#00AEEC]/40 shadow-[0_2px_12px_rgba(0,174,236,0.15)]'
									: 'bg-white/[0.02] border-white/10 hover:border-white/20'
							}`}
						>
							<div>
								<div className="flex items-center justify-between mb-1.5">
									<div className="flex items-center gap-2">
										<div
											className={`p-1.5 rounded-lg ${
												settings.dynamicLoudnessEnabled
													? 'bg-[#00AEEC] text-white'
													: 'bg-white/10 text-muted-foreground'
											}`}
										>
											<Moon className="w-3.5 h-3.5" />
										</div>
										<h4 className="text-xs font-semibold text-white">
											夜间动态等响度
										</h4>
									</div>
									<div
										className={`w-8 h-4.5 rounded-full transition-colors relative flex items-center p-0.5 ${
											settings.dynamicLoudnessEnabled
												? 'bg-[#00AEEC]'
												: 'bg-white/20'
										}`}
									>
										<div
											className={`w-3.5 h-3.5 rounded-full bg-white shadow-sm transition-transform ${
												settings.dynamicLoudnessEnabled
													? 'translate-x-3.5'
													: 'translate-x-0'
											}`}
										/>
									</div>
								</div>
								<p className="text-[10px] text-muted-foreground/90 leading-relaxed">
									基于人耳等响曲线，随底栏音量调低自动补偿 65Hz 低频与 11.5kHz 空气感，小音量不干瘪。
								</p>
							</div>
						</div>

						{/* Feature 3: Headphone Crossfeed */}
						<div
							onClick={handleCrossfeedToggle}
							className={`relative p-3.5 rounded-xl border transition-all cursor-pointer select-none flex flex-col justify-between ${
								settings.crossfeedEnabled && !isHeadphoneSpatialTakingOverCrossfeed
									? 'bg-[#00AEEC]/10 border-[#00AEEC]/40 shadow-[0_2px_12px_rgba(0,174,236,0.15)]'
									: 'bg-white/[0.02] border-white/10 hover:border-white/20'
							}`}
						>
							<div>
								<div className="flex items-center justify-between mb-1.5">
									<div className="flex items-center gap-2">
										<div
											className={`p-1.5 rounded-lg ${
												settings.crossfeedEnabled &&
												!isHeadphoneSpatialTakingOverCrossfeed
													? 'bg-[#00AEEC] text-white'
													: 'bg-white/10 text-muted-foreground'
											}`}
										>
											<Headphones className="w-3.5 h-3.5" />
										</div>
										<h4 className="text-xs font-semibold text-white">
											耳机防疲劳
										</h4>
									</div>
									<div
										className={`w-8 h-4.5 rounded-full transition-colors relative flex items-center p-0.5 ${
											settings.crossfeedEnabled
												? 'bg-[#00AEEC]'
												: 'bg-white/20'
										}`}
									>
										<div
											className={`w-3.5 h-3.5 rounded-full bg-white shadow-sm transition-transform ${
												settings.crossfeedEnabled
													? 'translate-x-3.5'
													: 'translate-x-0'
											}`}
										/>
									</div>
								</div>
								<p className="text-[10px] text-muted-foreground/90 leading-relaxed">
									{isHeadphoneSpatialTakingOverCrossfeed
										? '当前已由全景环绕耳机模式接管双耳交叉，自动旁通前置重复滤波防发闷。'
										: '微延迟双耳交叉模拟音箱自然声场扩散，消除耳机头中效应（音箱外放请关闭）。'}
								</p>
							</div>
						</div>
					</div>

					{/* Section C: 全景环绕空间音效面板 (Spatial Surround) */}
					<div
						className={`p-4 rounded-xl border transition-all ${
							settings.spatialSurroundEnabled
								? 'bg-gradient-to-br from-[#00AEEC]/12 via-[#1e1e24] to-indigo-500/10 border-[#00AEEC]/50 shadow-[0_4px_20px_rgba(0,174,236,0.15)]'
								: 'bg-white/[0.02] border-white/10'
						}`}
					>
						<div className="flex items-center justify-between mb-3.5">
							<div className="flex items-center gap-2.5">
								<div
									className={`p-2 rounded-xl transition-colors ${
										settings.spatialSurroundEnabled
											? 'bg-[#00AEEC] text-white shadow-md'
											: 'bg-white/10 text-muted-foreground'
									}`}
								>
									<Compass className="w-4 h-4" />
								</div>
								<div>
									<div className="flex items-center gap-2">
										<h4 className="text-xs font-semibold text-white">
											全景环绕空间音效
										</h4>
										<span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-[#00AEEC]/20 text-[#00AEEC] border border-[#00AEEC]/30">
											3D Spatial
										</span>
									</div>
									<p className="text-[11px] text-muted-foreground mt-0.5">
										{settings.spatialDeviceType === 'headphone'
											? '耳机双耳空间化定位、真脉冲漫射影院与差分 7.1 环绕'
											: '音箱近场声学优化：M/S 声场拉宽与微交叉延迟（已停用耳机 HRTF）'}
									</p>
								</div>
							</div>

							<button
								type="button"
								onClick={handleSpatialToggle}
								className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium transition-all ${
									settings.spatialSurroundEnabled
										? 'bg-[#00AEEC] text-white shadow-[0_2px_10px_rgba(0,174,236,0.35)]'
										: 'bg-white/10 text-muted-foreground hover:bg-white/15 hover:text-white'
								}`}
							>
								<div
									className={`w-2 h-2 rounded-full ${
										settings.spatialSurroundEnabled
											? 'bg-white animate-pulse'
											: 'bg-muted-foreground/60'
									}`}
								/>
								{settings.spatialSurroundEnabled ? '全景已开启' : '全景已关闭'}
							</button>
						</div>

						{/* 设备类型分段切换器 */}
						<div className="grid grid-cols-2 gap-2 p-1 bg-black/30 rounded-xl border border-white/5 mb-3.5">
							<button
								type="button"
								onClick={() => handleDeviceTypeChange('headphone')}
								className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-medium transition-all ${
									settings.spatialDeviceType === 'headphone'
										? 'bg-[#00AEEC] text-white shadow-sm'
										: 'text-muted-foreground hover:text-white hover:bg-white/5'
								}`}
							>
								<Headphones className="w-3.5 h-3.5" />
								<span>耳机</span>
							</button>
							<button
								type="button"
								onClick={() => handleDeviceTypeChange('speaker')}
								className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-medium transition-all ${
									settings.spatialDeviceType === 'speaker'
										? 'bg-[#00AEEC] text-white shadow-sm'
										: 'text-muted-foreground hover:text-white hover:bg-white/5'
								}`}
							>
								<Volume2 className="w-3.5 h-3.5" />
								<span>音箱</span>
							</button>
						</div>

						{settings.spatialDeviceType === 'headphone' ? (
							<div className="space-y-2.5">
								<div className="text-[11px] text-muted-foreground font-medium flex items-center justify-between">
									<span>耳机空间算法模式</span>
									<span className="text-[#00AEEC]">
										{settings.spatialHeadphoneMode === 'dts'
											? 'DTS Headphone:X (脉冲卷积影院)'
											: settings.spatialHeadphoneMode === 'hrtf'
												? 'HRTF 双耳定位'
												: settings.spatialHeadphoneMode === '8d'
													? '8D 动态全景环绕'
													: 'HeSuVi 7.1 (侧后真差分声场)'}
									</span>
								</div>

								<div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
									<button
										type="button"
										onClick={() => handleHeadphoneModeChange('dts')}
										className={`p-2.5 rounded-xl border text-left transition-all ${
											settings.spatialHeadphoneMode === 'dts'
												? 'bg-[#00AEEC]/15 border-[#00AEEC]/60 text-white shadow-sm'
												: 'bg-white/[0.02] border-white/5 text-muted-foreground hover:text-white hover:bg-white/5'
										}`}
									>
										<div className="flex items-center justify-between mb-1">
											<span className="text-xs font-semibold text-white">
												DTS 影院
											</span>
											{settings.spatialHeadphoneMode === 'dts' && (
												<Check className="w-3.5 h-3.5 text-[#00AEEC]" />
											)}
										</div>
										<p className="text-[10px] text-muted-foreground/90 leading-tight">
											立体声脉冲卷积大空间与澎湃低频包围
										</p>
									</button>

									<button
										type="button"
										onClick={() => handleHeadphoneModeChange('hrtf')}
										className={`p-2.5 rounded-xl border text-left transition-all ${
											settings.spatialHeadphoneMode === 'hrtf'
												? 'bg-[#00AEEC]/15 border-[#00AEEC]/60 text-white shadow-sm'
												: 'bg-white/[0.02] border-white/5 text-muted-foreground hover:text-white hover:bg-white/5'
										}`}
									>
										<div className="flex items-center justify-between mb-1">
											<span className="text-xs font-semibold text-white">
												HRTF 定位
											</span>
											{settings.spatialHeadphoneMode === 'hrtf' && (
												<Check className="w-3.5 h-3.5 text-[#00AEEC]" />
											)}
										</div>
										<p className="text-[10px] text-muted-foreground/90 leading-tight">
											纯净头部传输函数，声像前置消除头中效应
										</p>
									</button>

									<button
										type="button"
										onClick={() => handleHeadphoneModeChange('hesuvi')}
										className={`p-2.5 rounded-xl border text-left transition-all ${
											settings.spatialHeadphoneMode === 'hesuvi'
												? 'bg-[#00AEEC]/15 border-[#00AEEC]/60 text-white shadow-sm'
												: 'bg-white/[0.02] border-white/5 text-muted-foreground hover:text-white hover:bg-white/5'
										}`}
									>
										<div className="flex items-center justify-between mb-1">
											<span className="text-xs font-semibold text-white">
												HeSuVi 7.1
											</span>
											{settings.spatialHeadphoneMode === 'hesuvi' && (
												<Check className="w-3.5 h-3.5 text-[#00AEEC]" />
											)}
										</div>
										<p className="text-[10px] text-muted-foreground/90 leading-tight">
											主唱居中锁定，侧后真差分全通扩散环绕
										</p>
									</button>

									<button
										type="button"
										onClick={() => handleHeadphoneModeChange('8d')}
										className={`p-2.5 rounded-xl border text-left transition-all ${
											settings.spatialHeadphoneMode === '8d'
												? 'bg-[#00AEEC]/15 border-[#00AEEC]/60 text-white shadow-sm ring-1 ring-[#00AEEC]/40'
												: 'bg-white/[0.02] border-white/5 text-muted-foreground hover:text-white hover:bg-white/5'
										}`}
									>
										<div className="flex items-center justify-between mb-1">
											<span className="text-xs font-semibold text-white">
												8D 动态环绕
											</span>
											{settings.spatialHeadphoneMode === '8d' && (
												<Check className="w-3.5 h-3.5 text-[#00AEEC]" />
											)}
										</div>
										<p className="text-[10px] text-muted-foreground/90 leading-tight">
											360° 颅周恒功率动态公转与卷积微空间
										</p>
									</button>
								</div>

								{settings.spatialHeadphoneMode === '8d' && (
									<div className="p-3 rounded-xl bg-white/[0.02] border border-white/5 space-y-2 mt-2 animate-in fade-in duration-150">
										<div className="flex items-center justify-between">
											<span className="text-xs font-medium text-white flex items-center gap-1.5">
												<span>8D 绕脑公转周期</span>
												<span className="text-[10px] text-muted-foreground">(越小转速越快)</span>
											</span>
											<span className="text-xs font-mono font-semibold text-[#00AEEC]">
												{settings.spatial8dSpeed || 12} 秒 / 圈
											</span>
										</div>
										<div className="flex items-center gap-3">
											<span className="text-[10px] text-muted-foreground font-mono">5s</span>
											<input
												type="range"
												min="5"
												max="24"
												step="1"
												value={settings.spatial8dSpeed || 12}
												disabled={!settings.spatialSurroundEnabled}
												onChange={(e) => handle8dSpeedChange(parseFloat(e.target.value))}
												className="flex-1 h-1 bg-white/20 rounded-lg appearance-none cursor-pointer disabled:opacity-30"
												style={{ accentColor: '#00AEEC' }}
											/>
											<span className="text-[10px] text-muted-foreground font-mono">24s</span>
										</div>
										<div className="flex items-center justify-between pt-1">
											<div className="flex items-center gap-1.5">
												{[
													{ label: '动感 8s', speed: 8 },
													{ label: '标准 12s', speed: 12 },
													{ label: '沉浸 16s', speed: 16 },
												].map((preset) => (
													<button
														key={preset.speed}
														type="button"
														onClick={() => handle8dSpeedChange(preset.speed)}
														className={`px-2 py-0.5 rounded text-[10px] font-medium transition-all ${
															(settings.spatial8dSpeed || 12) === preset.speed
																? 'bg-[#00AEEC] text-white shadow-sm'
																: 'bg-white/5 hover:bg-white/10 text-muted-foreground hover:text-white'
														}`}
													>
														{preset.label}
													</button>
												))}
											</div>
											<span className="text-[10px] text-sky-400/90 font-medium flex items-center gap-1">
												<span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-ping inline-block mr-0.5" />
												360° 空间动态公转中
											</span>
										</div>
									</div>
								)}
							</div>
						) : (
							<div className="space-y-3">
								<div className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-300 text-[11px] leading-relaxed">
									<Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
									<span>
										<strong>音箱专属防干涉策略</strong>：音箱处于真实房间环境，空气中已具备天然双耳串扰。本模式已严格停用耳机 HRTF 滤波器，专享<strong>立体声拉宽</strong>与<strong>近场微交叉延迟</strong>。
									</span>
								</div>

								<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
									<div className="p-3 rounded-xl bg-white/[0.02] border border-white/5 space-y-2">
										<div className="flex items-center justify-between">
											<span className="text-xs font-medium text-white">
												立体声拉宽 (Stereo Widener)
											</span>
											<span className="text-xs font-mono font-semibold text-[#00AEEC]">
												{Math.round(settings.spatialSpeakerWidening * 100)}%
											</span>
										</div>
										<p className="text-[10px] text-muted-foreground leading-normal">
											M/S 侧向声场展开，突破桌面音箱狭窄间距限制；低频居中锁定防相位抵消。
										</p>
										<input
											type="range"
											min="0"
											max="1"
											step="0.05"
											value={settings.spatialSpeakerWidening}
											disabled={!settings.spatialSurroundEnabled}
											onChange={(e) =>
												handleSpeakerWideningChange(parseFloat(e.target.value))
											}
											className="w-full h-1 bg-white/20 rounded-lg appearance-none cursor-pointer disabled:opacity-30"
											style={{ accentColor: '#00AEEC' }}
										/>
									</div>

									<div className="p-3 rounded-xl bg-white/[0.02] border border-white/5 space-y-2">
										<div className="flex items-center justify-between">
											<span className="text-xs font-medium text-white">
												轻微交叉延迟 (Crossfeed Delay)
											</span>
											<span className="text-xs font-mono font-semibold text-[#00AEEC]">
												{Math.round(settings.spatialSpeakerCrossDelay * 100)}%
											</span>
										</div>
										<p className="text-[10px] text-muted-foreground leading-normal">
											近场微延时与高频柔化串扰补充，消除两端生硬剥离，让声像自然凝聚在眼前。
										</p>
										<input
											type="range"
											min="0"
											max="1"
											step="0.05"
											value={settings.spatialSpeakerCrossDelay}
											disabled={!settings.spatialSurroundEnabled}
											onChange={(e) =>
												handleSpeakerCrossDelayChange(parseFloat(e.target.value))
											}
											className="w-full h-1 bg-white/20 rounded-lg appearance-none cursor-pointer disabled:opacity-30"
											style={{ accentColor: '#00AEEC' }}
										/>
									</div>
								</div>
							</div>
						)}
					</div>

					{/* Section D: 10 频段专业图示均衡器与预设管理 */}
					<div className="p-4 rounded-xl bg-white/[0.02] border border-white/10 space-y-4">
						<div className="flex items-center justify-between">
							<span className="text-xs font-medium text-foreground/90 flex items-center gap-1.5">
								<AudioWaveform className="w-3.5 h-3.5 text-[#00AEEC]" />
								<span>10 频段图示均衡器 (-12dB ~ +12dB)</span>
							</span>

							<button
								onClick={handleMasterToggle}
								className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium transition-all ${
									settings.enabled
										? 'bg-[#00AEEC] text-white shadow-[0_2px_8px_rgba(0,174,236,0.35)]'
										: 'bg-white/10 text-muted-foreground hover:bg-white/15 hover:text-white'
								}`}
							>
								<span
									className={`w-1.5 h-1.5 rounded-full ${
										settings.enabled ? 'bg-white' : 'bg-muted-foreground/60'
									}`}
								/>
								<span>{settings.enabled ? '频段 EQ 已启用' : '频段 EQ 已旁通'}</span>
							</button>
						</div>

						{/* 官方频响曲线预设 */}
						<div className="space-y-2">
							<div className="text-[11px] text-muted-foreground flex items-center justify-between">
								<span className="flex items-center gap-1">
									<Bookmark className="w-3 h-3 text-[#00AEEC]" />
									<span>频响曲线预设：{activePreset?.name || '自定义'}</span>
								</span>
								<span>双击单根推子归零</span>
							</div>
							<div className="flex flex-wrap gap-1.5">
								{EQ_PRESETS.map((preset) => {
									const isSelected = settings.presetId === preset.id && settings.enabled
									return (
										<button
											key={preset.id}
											onClick={() => handleSelectPreset(preset)}
											className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all ${
												isSelected
													? 'bg-[#00AEEC] text-white shadow-sm'
													: 'bg-white/5 hover:bg-white/10 text-foreground/80 hover:text-white border border-white/5'
											}`}
										>
											{preset.name}
										</button>
									)
								})}
							</div>
						</div>

						{/* 自定义预设管理 */}
						<div className="pt-2 border-t border-white/5">
							<div className="flex items-center justify-between mb-2">
								<span className="text-[11px] text-muted-foreground/90 font-medium">
									我的自定义曲线 ({customPresets.length}/{MAX_CUSTOM_PRESETS})
								</span>

								{!isCreatingPreset && (
									<button
										onClick={handleStartCreatePreset}
										disabled={customPresets.length >= MAX_CUSTOM_PRESETS}
										className="flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-[#00AEEC]/15 hover:bg-[#00AEEC]/25 text-[#00AEEC] border border-[#00AEEC]/30 transition-all disabled:opacity-40"
									>
										<Plus className="w-3 h-3" />
										<span>保存当前曲线</span>
									</button>
								)}
							</div>

							{isCreatingPreset && (
								<div className="mb-2.5 p-2.5 rounded-xl bg-white/[0.04] border border-[#00AEEC]/40 space-y-2">
									<div className="flex items-center gap-2">
										<input
											type="text"
											value={presetNameInput}
											onChange={(e) => {
												setPresetNameInput(e.target.value)
												setSaveError(null)
											}}
											maxLength={16}
											autoFocus
											placeholder="请输入预设名称"
											onKeyDown={(e) => {
												if (e.key === 'Enter') handleConfirmSavePreset()
												if (e.key === 'Escape') setIsCreatingPreset(false)
											}}
											className="flex-1 bg-black/40 border border-white/10 rounded-lg px-2.5 py-1 text-xs text-white focus:outline-none focus:border-[#00AEEC]"
										/>
										<button
											onClick={handleConfirmSavePreset}
											className="px-3 py-1 rounded-lg bg-[#00AEEC] hover:bg-[#1bbefa] text-white text-xs font-medium"
										>
											保存
										</button>
										<button
											onClick={() => {
												setIsCreatingPreset(false)
												setSaveError(null)
											}}
											className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-muted-foreground hover:text-white text-xs"
										>
											取消
										</button>
									</div>
									{saveError && (
										<p className="text-[11px] text-red-400">{saveError}</p>
									)}
								</div>
							)}

							{customPresets.length > 0 && (
								<div className="flex flex-wrap gap-1.5 mb-2">
									{customPresets.map((preset) => {
										const isSelected = settings.presetId === preset.id
										return (
											<div
												key={preset.id}
												onClick={() => handleSelectPreset(preset)}
												className={`group flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-lg text-[11px] font-medium transition-all cursor-pointer ${
													isSelected
														? 'bg-[#00AEEC] text-white shadow-sm'
														: 'bg-white/5 hover:bg-white/10 text-foreground/80 border border-white/5'
												}`}
											>
												<span className="max-w-[100px] truncate">{preset.name}</span>
												<button
													onClick={(e) => handleDeletePreset(e, preset.id)}
													className="p-0.5 rounded hover:bg-black/30 text-white/60 hover:text-red-300"
													title="删除此预设"
												>
													<Trash2 className="w-3 h-3" />
												</button>
											</div>
										)
									})}
								</div>
							)}
						</div>

						{/* 10 Sliders */}
						<div className="grid grid-cols-10 gap-1.5 sm:gap-2 items-center pt-1">
							{EQ_FREQUENCIES.map((freq, idx) => {
								const gain = settings.gains[idx] ?? 0
								const label = EQ_FREQ_LABELS[idx]
								const isZero = Math.abs(gain) < 0.1
								return (
									<div
										key={freq}
										className="flex flex-col items-center group"
										onDoubleClick={() => handleResetBand(idx)}
									>
										<span
											onClick={() => handleResetBand(idx)}
											title="点击或双击归零"
											className={`text-[10px] font-mono font-medium mb-2 cursor-pointer transition-colors ${
												!isZero
													? 'text-[#00AEEC] font-semibold'
													: 'text-muted-foreground/70 group-hover:text-white'
											}`}
										>
											{gain > 0 ? `+${gain.toFixed(1)}` : gain.toFixed(1)}
										</span>

										<div className="relative w-6 h-36 flex items-center justify-center">
											<div className="absolute w-full h-[1px] bg-white/20 top-1/2 pointer-events-none" />
											<input
												type="range"
												min="-12"
												max="12"
												step="0.5"
												value={gain}
												disabled={!settings.enabled}
												onChange={(e) =>
													handleGainChange(idx, parseFloat(e.target.value))
												}
												className="eq-vertical-slider w-32 h-1 bg-white/10 rounded-lg appearance-none cursor-pointer disabled:opacity-30 -rotate-90"
												style={{ accentColor: '#00AEEC' }}
											/>
										</div>

										<span className="text-[10px] text-muted-foreground font-mono mt-2 group-hover:text-white transition-colors">
											{label}
										</span>
									</div>
								)
							})}
						</div>
					</div>

					{/* Section E: 平滑交叉淡入淡出 */}
					<div className="p-3.5 rounded-xl bg-white/[0.02] border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
						<div className="flex items-center gap-2.5">
							<div className="p-1.5 rounded-lg bg-white/10 text-muted-foreground">
								<Shuffle className="w-4 h-4" />
							</div>
							<div>
								<h4 className="text-xs font-semibold text-white flex items-center gap-2">
									平滑交叉淡入淡出 (Crossfade)
									{settings.crossfadeEnabled && (
										<span className="text-[10px] text-[#00AEEC] font-normal">
											{settings.crossfadeDuration.toFixed(1)} 秒
										</span>
									)}
								</h4>
							</div>
						</div>

						<div className="flex items-center gap-3">
							{settings.crossfadeEnabled && (
								<input
									type="range"
									min="0.5"
									max="3.0"
									step="0.1"
									value={settings.crossfadeDuration}
									onChange={(e) =>
										handleCrossfadeDurationChange(parseFloat(e.target.value))
									}
									className="w-24 h-1 bg-white/20 rounded-lg appearance-none cursor-pointer"
									style={{ accentColor: '#00AEEC' }}
								/>
							)}

							<button
								onClick={handleCrossfadeToggle}
								className={`px-3 py-1 rounded-full text-xs font-medium transition-all ${
									settings.crossfadeEnabled
										? 'bg-[#00AEEC] text-white shadow-sm'
										: 'bg-white/10 text-muted-foreground hover:bg-white/15'
								}`}
							>
								{settings.crossfadeEnabled ? '已开启' : '已关闭'}
							</button>
						</div>
					</div>
				</div>

				{/* 3. Footer Bar */}
				<div className="flex items-center justify-between px-6 py-3 border-t border-white/10 bg-white/[0.02]">
					<button
						onClick={handleResetAll}
						className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-muted-foreground hover:text-white hover:bg-white/10 transition-colors"
					>
						<RotateCcw className="w-3.5 h-3.5" />
						<span>重置全部听感与 EQ</span>
					</button>

					<button
						onClick={onClose}
						className="px-5 py-1.5 rounded-lg bg-[#00AEEC] hover:bg-[#1bbefa] active:bg-[#009fd6] text-white text-xs font-medium shadow-[0_2px_10px_rgba(0,174,236,0.4)] transition-all"
					>
						完成
					</button>
				</div>
			</div>
		</div>,
		document.body,
	)
}
