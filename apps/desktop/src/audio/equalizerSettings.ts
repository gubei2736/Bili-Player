export const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const
export const EQ_FREQ_LABELS = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'] as const

export interface EQPreset {
	id: string
	name: string
	gains: number[] // 10 values in range [-12, +12]
	desc: string
}

export const EQ_PRESETS: EQPreset[] = [
	{
		id: 'flat',
		name: '默认平直',
		gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
		desc: '',
	},
	{
		id: 'vocal',
		name: '人声增强',
		gains: [-1.5, -1.0, 0, 1.5, 3.5, 4.5, 3.5, 2.0, 1.0, 0],
		desc: '突出中频人声清晰度，削弱低音轰鸣，翻唱与播客必备',
	},
	{
		id: 'treble',
		name: '清亮通透',
		gains: [-1.0, -0.5, 0, 0, 0.5, 1.5, 3.0, 4.5, 4.0, 3.0],
		desc: '提升高频泛音与空气感，乐器声线更明亮分明',
	},
	{
		id: 'bass',
		name: '澎湃低音',
		gains: [4.5, 4.0, 2.5, 1.0, 0, 0, 0.5, 1.0, 1.0, 0.5],
		desc: '增强次低频与打击感，建议搭配虚拟重低音旋钮获得更强回弹',
	},
	{
		id: 'pop',
		name: '温暖流行',
		gains: [1.5, 2.5, 2.0, 1.0, 1.5, 2.5, 3.0, 2.5, 1.5, 0.5],
		desc: '温润耐听的微 V 曲线，兼顾节奏感与人声耐听度',
	},
	{
		id: 'classical',
		name: '古典交响',
		gains: [3.5, 3.0, 2.0, 0, -1.0, 0, 1.5, 2.5, 3.5, 3.0],
		desc: '强化大动态声场与交响管弦乐声部层次感',
	},
	{
		id: 'rock',
		name: '摇滚动感',
		gains: [4.0, 3.5, 2.0, -0.5, -1.5, 1.0, 2.5, 3.0, 3.5, 4.0],
		desc: '增强贝斯、电吉他扫弦与底鼓打击力度',
	},
	{
		id: 'custom',
		name: '自定义',
		gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
		desc: '自由微调每个频段增益',
	},
]

export type SpatialDeviceType = 'headphone' | 'speaker'
export type SpatialHeadphoneMode = 'hrtf' | 'dts' | 'hesuvi' | '8d'
export type ReverbSpaceType = 'studio' | 'livehouse' | 'hall' | 'lounge'
export type SoundFlavorSceneId =
	| 'pure'
	| 'vocal_poison'
	| 'livehouse'
	| 'vinyl_warm'
	| 'bass_cannon'
	| 'late_night'
	| 'custom'

export interface EqualizerSettings {
	enabled: boolean
	presetId: string
	gains: number[]
	vocalEnhancerEnabled: boolean
	vocalEnhancerIntensity: number // dB, default 3.5
	crossfeedEnabled: boolean
	crossfadeEnabled: boolean
	crossfadeDuration: number // seconds, default 1.2
	// 心理声学听感染色配置
	activeFlavorId: SoundFlavorSceneId
	psychoBass: number // 0.0 ~ 1.0, 心理声学虚拟重低音弹性
	tubeWarmth: number // 0.0 ~ 1.0, 电子管偶次谐波温暖染色
	reverbMix: number // 0.0 ~ 1.0, 真卷积混响空间包裹度
	reverbSpace: ReverbSpaceType // 卷积空间声学模型
	dynamicLoudnessEnabled: boolean // 夜间小音量动态等响度补偿 (Fletcher-Munson)
	// 全景环绕配置
	spatialSurroundEnabled: boolean
	spatialDeviceType: SpatialDeviceType
	spatialHeadphoneMode: SpatialHeadphoneMode
	spatialSpeakerWidening: number // 0.0 ~ 1.0, 电脑音箱立体声拉宽程度
	spatialSpeakerCrossDelay: number // 0.0 ~ 1.0, 电脑音箱轻微交叉延迟深度
	spatial8dSpeed: number // 8D 环绕公转速度 (秒/圈)，默认 12 秒
}

export const DEFAULT_EQ_SETTINGS: EqualizerSettings = {
	enabled: false,
	presetId: 'flat',
	gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
	vocalEnhancerEnabled: false,
	vocalEnhancerIntensity: 3.5,
	crossfeedEnabled: false,
	crossfadeEnabled: true,
	crossfadeDuration: 1.2,
	activeFlavorId: 'pure',
	psychoBass: 0,
	tubeWarmth: 0,
	reverbMix: 0,
	reverbSpace: 'studio',
	dynamicLoudnessEnabled: false,
	spatialSurroundEnabled: false,
	spatialDeviceType: 'headphone',
	spatialHeadphoneMode: 'dts',
	spatialSpeakerWidening: 0.6,
	spatialSpeakerCrossDelay: 0.4,
	spatial8dSpeed: 12,
}

export interface SoundFlavorScene {
	id: Exclude<SoundFlavorSceneId, 'custom'>
	name: string
	subtitle: string
	patch: Partial<EqualizerSettings>
}

export const SOUND_FLAVOR_SCENES: SoundFlavorScene[] = [
	{
		id: 'pure',
		name: '原汁原味',
		subtitle: '关闭染色与空间混响',
		patch: {
			activeFlavorId: 'pure',
			enabled: false,
			presetId: 'flat',
			gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
			psychoBass: 0,
			tubeWarmth: 0,
			reverbMix: 0,
			vocalEnhancerEnabled: false,
			dynamicLoudnessEnabled: false,
			crossfeedEnabled: false,
		},
	},
	{
		id: 'vocal_poison',
		name: '女声贴耳毒药',
		subtitle: '中置主唱靠前 · 柔化齿音 · 清澈呼吸感',
		patch: {
			activeFlavorId: 'vocal_poison',
			enabled: true,
			presetId: 'custom',
			gains: [-1.5, -1.0, -0.5, -1.0, 0.5, 1.5, 1.2, -1.5, 1.0, 1.8],
			vocalEnhancerEnabled: true,
			vocalEnhancerIntensity: 3.5,
			psychoBass: 0,
			tubeWarmth: 0.25,
			reverbSpace: 'studio',
			reverbMix: 0.18,
			dynamicLoudnessEnabled: false,
			crossfeedEnabled: false,
		},
	},
	{
		id: 'livehouse',
		name: 'Livehouse 现场',
		subtitle: '舞台侧墙反射 · 鼓点弹跳与宽广临场',
		patch: {
			activeFlavorId: 'livehouse',
			enabled: true,
			presetId: 'custom',
			gains: [1.5, 2.0, 0.5, -1.0, 0, 0.5, 1.0, 1.5, 2.0, 1.5],
			vocalEnhancerEnabled: false,
			psychoBass: 0.35,
			tubeWarmth: 0.15,
			reverbSpace: 'livehouse',
			reverbMix: 0.36,
			dynamicLoudnessEnabled: false,
			crossfeedEnabled: false,
		},
	},
	{
		id: 'vinyl_warm',
		name: '黑胶胆机暖声',
		subtitle: '醇厚电子管偶次谐波 · 柔化数码毛刺',
		patch: {
			activeFlavorId: 'vinyl_warm',
			enabled: true,
			presetId: 'custom',
			gains: [1.0, 1.8, 1.8, 1.0, 0.5, 0.3, -0.5, -1.5, -2.5, -3.5],
			vocalEnhancerEnabled: false,
			psychoBass: 0.2,
			tubeWarmth: 0.72,
			reverbSpace: 'lounge',
			reverbMix: 0.24,
			dynamicLoudnessEnabled: false,
			crossfeedEnabled: false,
		},
	},
	{
		id: 'bass_cannon',
		name: '澎湃低音炮',
		subtitle: '强力次低频倍频激励 · 紧致有力不轰头',
		patch: {
			activeFlavorId: 'bass_cannon',
			enabled: true,
			presetId: 'custom',
			gains: [2.2, 2.6, 1.0, -1.5, 0, 0.3, 0.5, 1.0, 1.5, 1.0],
			vocalEnhancerEnabled: false,
			psychoBass: 0.75,
			tubeWarmth: 0.15,
			reverbSpace: 'studio',
			reverbMix: 0.08,
			dynamicLoudnessEnabled: false,
			crossfeedEnabled: false,
		},
	},
	{
		id: 'late_night',
		name: '深夜小音量等响',
		subtitle: 'Fletcher-Munson 等响补偿 · 低音量仍饱满',
		patch: {
			activeFlavorId: 'late_night',
			enabled: true,
			presetId: 'custom',
			gains: [1.0, 1.5, 0.5, 0, 0, 0.5, 0.3, -0.5, 0.5, 1.0],
			vocalEnhancerEnabled: false,
			dynamicLoudnessEnabled: true,
			crossfeedEnabled: true,
			psychoBass: 0.2,
			tubeWarmth: 0.42,
			reverbSpace: 'lounge',
			reverbMix: 0.24,
		},
	},
]

export const REVERB_SPACE_OPTIONS: Array<{
	id: ReverbSpaceType
	name: string
	desc: string
}> = [
	{ id: 'studio', name: '录音棚', desc: '贴耳微润早期反射，人声凝聚清晰' },
	{ id: 'livehouse', name: 'Livehouse', desc: '紧凑舞台临场反射，乐队与现场感强烈' },
	{ id: 'hall', name: '音乐厅', desc: '宽广深邃漫射尾音，适合 OST 与纯音乐' },
	{ id: 'lounge', name: '深夜卧室', desc: '高频柔暗温暖包裹，慵懒松弛耐听' },
]

export function isAnyAudioFxActive(s: EqualizerSettings): boolean {
	return Boolean(
		s.enabled ||
			s.vocalEnhancerEnabled ||
			s.crossfeedEnabled ||
			s.spatialSurroundEnabled ||
			s.dynamicLoudnessEnabled ||
			s.psychoBass > 0.01 ||
			s.tubeWarmth > 0.01 ||
			s.reverbMix > 0.01,
	)
}

/**
 * 计算 10 段均衡器的峰值防削波净空配平增益 (Auto-Preamp Headroom Gain)。
 * 配合 Cut & Boost 平衡氛围场景，既保持与「原汁原味」接近的主观响度，又确保 0dBFS 满幅歌曲全链路零削波破音。
 */
export function computeAutoEqPreampGain(s: EqualizerSettings): number {
	let autoTrimDb = 0
	if (s.enabled && Array.isArray(s.gains)) {
		let maxPos = 0
		let posSum = 0
		for (let i = 0; i < s.gains.length; i++) {
			const g = s.gains[i]
			if (typeof g === 'number' && g > 0) {
				if (g > maxPos) maxPos = g
				posSum += g
			}
		}
		if (maxPos > 0) {
			// 考虑相邻 Q=1.4 滤波器的频带叠加，按 0.66 * maxPos + 温和相邻余量预留峰值净空（兼顾等响度与零破音）
			const extraOverlap = Math.max(0, (posSum - maxPos) * 0.08)
			autoTrimDb += Math.min(10.5, maxPos * 0.66 + Math.min(1.8, extraOverlap))
		}
	}
	// 开启前置 Crossfeed 时仅对低频有少量同相叠加，预留 0.8dB 温和净空
	const isHeadphoneSpatial = Boolean(
		s.spatialSurroundEnabled &&
			(s.spatialDeviceType || 'headphone') === 'headphone',
	)
	if (s.crossfeedEnabled && !isHeadphoneSpatial) {
		autoTrimDb += 0.8
	}
	if (autoTrimDb <= 0.05) return 1.0
	return Math.pow(10, -autoTrimDb / 20)
}

const EQ_STORAGE_KEY = 'bbplayer_equalizer_settings_v1'

export function getEqualizerSettings(): EqualizerSettings {
	try {
		const raw = localStorage.getItem(EQ_STORAGE_KEY)
		if (raw) {
			const parsed = JSON.parse(raw)
			return {
				...DEFAULT_EQ_SETTINGS,
				...parsed,
				gains:
					Array.isArray(parsed.gains) && parsed.gains.length === 10
						? parsed.gains
						: [...DEFAULT_EQ_SETTINGS.gains],
			}
		}
	} catch {}
	return { ...DEFAULT_EQ_SETTINGS }
}

export function saveEqualizerSettings(settings: EqualizerSettings): void {
	try {
		localStorage.setItem(EQ_STORAGE_KEY, JSON.stringify(settings))
		if (typeof window !== 'undefined') {
			window.dispatchEvent(
				new CustomEvent('bbplayer:equalizer-changed', { detail: settings }),
			)
		}
	} catch {}
}

export const MAX_CUSTOM_PRESETS = 6
export const CUSTOM_PRESETS_STORAGE_KEY = 'bbplayer_custom_eq_presets_v1'

export function getCustomPresets(): EQPreset[] {
	try {
		const raw = localStorage.getItem(CUSTOM_PRESETS_STORAGE_KEY)
		if (raw) {
			const parsed = JSON.parse(raw)
			if (Array.isArray(parsed)) {
				return parsed
					.filter(
						(p) =>
							p &&
							typeof p.id === 'string' &&
							typeof p.name === 'string' &&
							Array.isArray(p.gains) &&
							p.gains.length === 10,
					)
					.slice(0, MAX_CUSTOM_PRESETS)
			}
		}
	} catch {}
	return []
}

export function saveCustomPreset(
	name: string,
	gains: number[],
): { success: boolean; preset?: EQPreset; message?: string } {
	try {
		const current = getCustomPresets()
		if (current.length >= MAX_CUSTOM_PRESETS) {
			return {
				success: false,
				message: `自定义预设最多只能保存 ${MAX_CUSTOM_PRESETS} 条，请先删除不需要的预设`,
			}
		}
		const trimmedName = name.trim() || `自定义预设 ${current.length + 1}`
		const newPreset: EQPreset = {
			id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
			name: trimmedName,
			gains: [...gains],
			desc: '用户自定义均衡器参数',
		}
		const updated = [...current, newPreset]
		localStorage.setItem(CUSTOM_PRESETS_STORAGE_KEY, JSON.stringify(updated))
		return { success: true, preset: newPreset }
	} catch (e: any) {
		return { success: false, message: e?.message || '保存预设失败' }
	}
}

export function updateCustomPreset(
	id: string,
	name: string,
	gains: number[],
): { success: boolean; preset?: EQPreset; message?: string } {
	try {
		const current = getCustomPresets()
		const idx = current.findIndex((p) => p.id === id)
		if (idx === -1) {
			return { success: false, message: '未找到对应预设' }
		}
		const updatedItem: EQPreset = {
			...current[idx]!,
			name: name.trim() || current[idx]!.name,
			gains: [...gains],
		}
		current[idx] = updatedItem
		localStorage.setItem(CUSTOM_PRESETS_STORAGE_KEY, JSON.stringify(current))
		return { success: true, preset: updatedItem }
	} catch (e: any) {
		return { success: false, message: e?.message || '更新预设失败' }
	}
}

export function deleteCustomPreset(id: string): void {
	try {
		const current = getCustomPresets()
		const filtered = current.filter((p) => p.id !== id)
		localStorage.setItem(CUSTOM_PRESETS_STORAGE_KEY, JSON.stringify(filtered))
	} catch {}
}
