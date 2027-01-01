import type { ReverbSpaceType } from './equalizerSettings'

interface SpaceAcousticModel {
	durationSec: number
	preDelaySec: number
	buildUpSec: number // 漫射尾音起音涌起时长（音乐厅慢涌起，录音棚极快贴耳）
	decayRate: number // 指数衰减系数 (-60dB = 6.908 / RT60)
	highpassHz: number // 空间内部低切频率（Livehouse 保留更多中低频鼓点回弹）
	initialDampingHz: number // 混响起始高频空气截止频率
	tailDampingHz: number // 混响尾端高频吸收截止频率
	earlyTapWeight: number // 早期反射簇相对权重
	tailWeight: number // 后期漫射尾音相对权重
	earlyTapDampingHz?: number // 可选早期反射柔化低通（用于深夜卧室天鹅绒质感）
	sideWidth: number // M/S 立体声侧向宽度系数 (<1.0 收紧聚拢，>1.3 宏大宽广)
	earlyTapsL: Array<[number, number]> // [timeSec, amplitude]
	earlyTapsR: Array<[number, number]>
	/**
	 * 离散卷积单声道等效 L2 能量范数目标 sqrt(0.5 * sum(L^2 + R^2))。
	 * 数学上 L2 范数 <= 0.95 才能保证 0dBFS 宽带音乐卷积后平均功率不放大、绝不炸音削波！
	 */
	targetL2Norm: number
}

const SPACE_MODELS: Record<ReverbSpaceType, SpaceAcousticModel> = {
	// 1. 录音棚：极短 5ms 贴耳预延迟、0.42s 干脆收尾、明亮清晰木质早期反射、收紧居中聚拢人声
	studio: {
		durationSec: 0.42,
		preDelaySec: 0.005,
		buildUpSec: 0.008,
		decayRate: 16.5,
		highpassHz: 175,
		initialDampingHz: 11500,
		tailDampingHz: 4200,
		earlyTapWeight: 0.46,
		tailWeight: 0.34,
		sideWidth: 0.85,
		earlyTapsL: [
			[0.005, 0.72],
			[0.011, -0.54],
			[0.017, 0.42],
			[0.024, -0.32],
			[0.032, 0.24],
		],
		earlyTapsR: [
			[0.007, 0.70],
			[0.013, -0.52],
			[0.020, 0.40],
			[0.027, -0.30],
			[0.035, 0.22],
		],
		targetL2Norm: 0.78,
	},
	// 2. Livehouse：18ms 舞台纵深、1.25s 现场尾音、强烈左右不对称侧墙 slapback 反射与中低频鼓点回弹
	livehouse: {
		durationSec: 1.25,
		preDelaySec: 0.018,
		buildUpSec: 0.016,
		decayRate: 5.5,
		highpassHz: 105,
		initialDampingHz: 9600,
		tailDampingHz: 2600,
		earlyTapWeight: 0.44,
		tailWeight: 0.62,
		sideWidth: 1.35,
		earlyTapsL: [
			[0.014, 0.76],
			[0.026, -0.62],
			[0.039, 0.50],
			[0.056, -0.40],
			[0.074, 0.32],
			[0.091, -0.24],
		],
		earlyTapsR: [
			[0.019, 0.74],
			[0.032, -0.58],
			[0.047, 0.48],
			[0.063, -0.38],
			[0.082, 0.30],
			[0.098, -0.22],
		],
		targetL2Norm: 0.80,
	},
	// 3. 音乐厅：44ms 宽阔厅堂预延迟、60ms 慢涌起宏大云雾尾音、2.55s 悠长璀璨泛音与 1.65x 宽广侧向声场
	hall: {
		durationSec: 2.55,
		preDelaySec: 0.044,
		buildUpSec: 0.06,
		decayRate: 2.65,
		highpassHz: 145,
		initialDampingHz: 13500,
		tailDampingHz: 3200,
		earlyTapWeight: 0.28,
		tailWeight: 0.88,
		sideWidth: 1.65,
		earlyTapsL: [
			[0.028, 0.56],
			[0.049, 0.48],
			[0.073, -0.40],
			[0.104, 0.34],
			[0.138, -0.28],
		],
		earlyTapsR: [
			[0.035, 0.54],
			[0.057, 0.46],
			[0.084, -0.38],
			[0.115, 0.32],
			[0.149, -0.26],
		],
		targetL2Norm: 0.82,
	},
	// 4. 深夜卧室：12ms 近身温暖、2.6kHz->950Hz 浓厚软装吸音暖暗高频阻尼、丝绒般慵懒松弛包裹
	lounge: {
		durationSec: 0.88,
		preDelaySec: 0.012,
		buildUpSec: 0.02,
		decayRate: 7.8,
		highpassHz: 135,
		initialDampingHz: 2600,
		tailDampingHz: 950,
		earlyTapWeight: 0.34,
		tailWeight: 0.56,
		earlyTapDampingHz: 2400,
		sideWidth: 1.1,
		earlyTapsL: [
			[0.011, 0.60],
			[0.022, -0.44],
			[0.037, 0.33],
			[0.053, -0.23],
		],
		earlyTapsR: [
			[0.015, 0.58],
			[0.027, -0.42],
			[0.043, 0.31],
			[0.059, -0.22],
		],
		targetL2Norm: 0.78,
	},
}

function createMulberry32(seed: number): () => number {
	let a = seed >>> 0
	return () => {
		a |= 0
		a = (a + 0x6d2b79f5) | 0
		let t = Math.imul(a ^ (a >>> 15), 1 | a)
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296
	}
}

/**
 * 在内存中纯数学合成高区分度双耳去相关立体声空间脉冲响应 (IR)。
 * 4 种空间模型拥有截然不同的预延迟、早期反射密度、频谱明暗阻尼与 M/S 声场宽度；
 * 末端采用严格的 L2 能量范数归一化（<= 0.95），从数学根源杜绝长卷积能量爆炸与破音。
 */
export function synthesizeStereoImpulseChannels(
	sampleRate: number,
	space: ReverbSpaceType,
): { left: Float32Array; right: Float32Array; durationSec: number } {
	const sr = Math.max(8000, Math.min(192000, sampleRate || 48000))
	const model = SPACE_MODELS[space] || SPACE_MODELS.studio
	const totalSamples = Math.max(256, Math.floor(sr * model.durationSec))
	const preDelaySamples = Math.floor(sr * model.preDelaySec)

	const left = new Float32Array(totalSamples)
	const right = new Float32Array(totalSamples)

	const randL = createMulberry32(0x13579bdf ^ space.length)
	const randR = createMulberry32(0x2468ace1 ^ (space.charCodeAt(0) << 8))

	let lpStateL = 0
	let lpStateR = 0
	let lpStateL2 = 0
	let lpStateR2 = 0
	let hpPrevInL = 0
	let hpPrevOutL = 0
	let hpPrevInR = 0
	let hpPrevOutR = 0
	const hpAlpha = Math.exp((-2 * Math.PI * model.highpassHz) / sr)
	const useTwoPoleDamping = Boolean(model.earlyTapDampingHz)

	const tailSpan = Math.max(1, totalSamples - preDelaySamples)
	const buildUpSamples = Math.max(1, Math.floor(sr * model.buildUpSec))

	// 1. 合成后期去相关立体声漫射尾音
	for (let i = preDelaySamples; i < totalSamples; i++) {
		const relIdx = i - preDelaySamples
		const progress = relIdx / tailSpan
		const tSec = relIdx / sr

		const buildUp =
			relIdx < buildUpSamples
				? Math.pow(relIdx / buildUpSamples, 1.35)
				: 1.0
		const decayEnv = Math.exp(-model.decayRate * tSec) * buildUp

		const cutoffHz =
			model.initialDampingHz +
			(model.tailDampingHz - model.initialDampingHz) * Math.pow(progress, 0.72)
		const lpCoeff = 1 - Math.exp((-2 * Math.PI * cutoffHz) / sr)

		const whiteL = (randL() + randL() + randL()) * 0.6667 - 1.0
		const whiteR = (randR() + randR() + randR()) * 0.6667 - 1.0

		lpStateL += lpCoeff * (whiteL - lpStateL)
		lpStateR += lpCoeff * (whiteR - lpStateR)

		let filteredL = lpStateL
		let filteredR = lpStateR
		if (useTwoPoleDamping) {
			lpStateL2 += lpCoeff * (lpStateL - lpStateL2)
			lpStateR2 += lpCoeff * (lpStateR - lpStateR2)
			filteredL = lpStateL2
			filteredR = lpStateR2
		}

		const dampedL = filteredL * decayEnv
		const dampedR = filteredR * decayEnv

		hpPrevOutL = hpAlpha * (hpPrevOutL + dampedL - hpPrevInL)
		hpPrevInL = dampedL
		hpPrevOutR = hpAlpha * (hpPrevOutR + dampedR - hpPrevInR)
		hpPrevInR = dampedR

		left[i] = hpPrevOutL * model.tailWeight
		right[i] = hpPrevOutR * model.tailWeight
	}

	// 2. 按各空间物理特征注入鲜明的早期反射簇
	const earlyL = new Float32Array(totalSamples)
	const earlyR = new Float32Array(totalSamples)
	const injectEarlyTaps = (
		buf: Float32Array,
		taps: Array<[number, number]>,
	) => {
		const spread = Math.max(2, Math.floor(sr * 0.0009))
		for (const [tapSec, amp] of taps) {
			const center = Math.floor(tapSec * sr)
			for (let k = -spread; k <= spread; k++) {
				const idx = center + k
				if (idx >= 0 && idx < buf.length) {
					const weight = 1 - Math.abs(k) / (spread + 1)
					buf[idx] += amp * weight * model.earlyTapWeight
				}
			}
		}
	}

	injectEarlyTaps(earlyL, model.earlyTapsL)
	injectEarlyTaps(earlyR, model.earlyTapsR)

	// 暖暗空间（如深夜卧室）对早期反射额外施加软装高频吸音滤波
	if (model.earlyTapDampingHz && model.earlyTapDampingHz > 0) {
		const eLpCoeff = 1 - Math.exp((-2 * Math.PI * model.earlyTapDampingHz) / sr)
		let eStateL = 0
		let eStateR = 0
		for (let i = 0; i < totalSamples; i++) {
			eStateL += eLpCoeff * (earlyL[i]! - eStateL)
			eStateR += eLpCoeff * (earlyR[i]! - eStateR)
			left[i] += eStateL
			right[i] += eStateR
		}
	} else {
		for (let i = 0; i < totalSamples; i++) {
			left[i] += earlyL[i]!
			right[i] += earlyR[i]!
		}
	}

	// 3. 按空间类型塑形 M/S 侧向声场宽度（录音棚紧致聚拢 <-> 音乐厅宽广环抱）
	const sw = model.sideWidth
	if (Math.abs(sw - 1.0) > 1e-4) {
		for (let i = 0; i < totalSamples; i++) {
			const l = left[i]!
			const r = right[i]!
			const mid = 0.5 * (l + r)
			const side = 0.5 * (l - r) * sw
			left[i] = mid + side
			right[i] = mid - side
		}
	}

	// 4. 末端 25ms 余弦窗平滑收尾
	const fadeOutLen = Math.min(totalSamples, Math.floor(sr * 0.025))
	for (let k = 0; k < fadeOutLen; k++) {
		const idx = totalSamples - fadeOutLen + k
		const w = 0.5 * (1 + Math.cos((Math.PI * k) / fadeOutLen))
		left[idx] *= w
		right[idx] *= w
	}

	// 5. 核心防破音：按单声道等效 L2 能量范数 sqrt(0.5 * sum(L^2 + R^2)) 归一化到 targetL2Norm (< 1.0)
	// 使得任意采样率与混响时长下的卷积输出功率恒等于 targetL2Norm^2 * 输入功率，绝不产生增益爆炸
	let totalEnergy = 0
	for (let i = 0; i < totalSamples; i++) {
		totalEnergy += left[i]! * left[i]! + right[i]! * right[i]!
	}
	const currentL2Norm = Math.sqrt(0.5 * totalEnergy)
	if (currentL2Norm > 1e-8) {
		const scale = model.targetL2Norm / currentL2Norm
		for (let i = 0; i < totalSamples; i++) {
			left[i] = Math.max(-0.95, Math.min(0.95, left[i]! * scale))
			right[i] = Math.max(-0.95, Math.min(0.95, right[i]! * scale))
		}
	}

	return { left, right, durationSec: model.durationSec }
}

const irBufferCache = new WeakMap<
	AudioContext,
	Partial<Record<ReverbSpaceType, AudioBuffer>>
>()

export function getOrCreateImpulseBuffer(
	audioCtx: AudioContext,
	space: ReverbSpaceType,
): AudioBuffer {
	let ctxMap = irBufferCache.get(audioCtx)
	if (!ctxMap) {
		ctxMap = {}
		irBufferCache.set(audioCtx, ctxMap)
	}
	const cached = ctxMap[space]
	if (cached) {
		return cached
	}

	const { left, right } = synthesizeStereoImpulseChannels(
		audioCtx.sampleRate,
		space,
	)
	const buffer = audioCtx.createBuffer(2, left.length, audioCtx.sampleRate)
	buffer.getChannelData(0).set(left)
	buffer.getChannelData(1).set(right)
	ctxMap[space] = buffer
	return buffer
}
