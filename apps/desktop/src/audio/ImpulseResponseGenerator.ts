import type { ReverbSpaceType } from './equalizerSettings'

interface SpaceAcousticModel {
	durationSec: number
	preDelaySec: number
	decayRate: number // 指数衰减系数 (-60dB = 6.908 / RT60)
	initialDampingHz: number // 混响起始高频空气截止频率
	tailDampingHz: number // 混响尾端高频吸收截止频率
	earlyTapsL: Array<[number, number]> // [timeSec, amplitude]
	earlyTapsR: Array<[number, number]>
	targetRms: number // 统一输出能量校准目标
}

const SPACE_MODELS: Record<ReverbSpaceType, SpaceAcousticModel> = {
	studio: {
		durationSec: 0.55,
		preDelaySec: 0.012,
		decayRate: 13.5,
		initialDampingHz: 8500,
		tailDampingHz: 2600,
		earlyTapsL: [
			[0.011, 0.52],
			[0.019, -0.38],
			[0.029, 0.31],
			[0.043, -0.22],
		],
		earlyTapsR: [
			[0.014, 0.5],
			[0.023, -0.36],
			[0.034, 0.29],
			[0.047, -0.21],
		],
		targetRms: 0.085,
	},
	livehouse: {
		durationSec: 1.15,
		preDelaySec: 0.021,
		decayRate: 6.4,
		initialDampingHz: 7800,
		tailDampingHz: 2100,
		earlyTapsL: [
			[0.017, 0.62],
			[0.028, -0.48],
			[0.041, 0.39],
			[0.059, -0.31],
			[0.079, 0.24],
		],
		earlyTapsR: [
			[0.021, 0.6],
			[0.033, -0.46],
			[0.047, 0.37],
			[0.064, -0.29],
			[0.086, 0.23],
		],
		targetRms: 0.078,
	},
	hall: {
		durationSec: 1.9,
		preDelaySec: 0.03,
		decayRate: 3.7,
		initialDampingHz: 9200,
		tailDampingHz: 2000,
		earlyTapsL: [
			[0.024, 0.45],
			[0.039, 0.38],
			[0.057, -0.32],
			[0.081, 0.27],
			[0.109, -0.22],
		],
		earlyTapsR: [
			[0.029, 0.44],
			[0.044, 0.37],
			[0.063, -0.31],
			[0.088, 0.26],
			[0.117, -0.21],
		],
		targetRms: 0.068,
	},
	lounge: {
		durationSec: 0.85,
		preDelaySec: 0.016,
		decayRate: 8.6,
		initialDampingHz: 4200,
		tailDampingHz: 1250,
		earlyTapsL: [
			[0.015, 0.48],
			[0.027, -0.35],
			[0.042, 0.26],
		],
		earlyTapsR: [
			[0.018, 0.46],
			[0.031, -0.34],
			[0.046, 0.25],
		],
		targetRms: 0.082,
	},
}

/**
 * 确定性 Mulberry32 伪随机数生成器，保证每次合成的脉冲响应稳定一致且左右声道完全正交去相关。
 */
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
 * 在内存中纯数学合成高密度双耳去相关立体声空间脉冲响应 (IR)。
 * 包含非公倍早期反射簇 + 随时间高频空气阻尼吸收的漫射尾音，消除裸 DelayNode 的塑料空桶感。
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
	// 微弱高通状态消除混响尾音超低频直流淤积
	let hpPrevInL = 0
	let hpPrevOutL = 0
	let hpPrevInR = 0
	let hpPrevOutR = 0
	const hpAlpha = Math.exp((-2 * Math.PI * 130) / sr)

	const tailSpan = Math.max(1, totalSamples - preDelaySamples)
	// 漫射建立柔和淡入包络 (18ms)，避免混响突兀撞击直达声
	const buildUpSamples = Math.max(1, Math.floor(sr * 0.018))

	for (let i = preDelaySamples; i < totalSamples; i++) {
		const relIdx = i - preDelaySamples
		const progress = relIdx / tailSpan
		const tSec = relIdx / sr

		const buildUp = relIdx < buildUpSamples ? relIdx / buildUpSamples : 1.0
		const decayEnv = Math.exp(-model.decayRate * tSec) * buildUp

		// 随时间推进模拟空气对高频的渐进吸收，尾音丝滑温暖不刺耳
		const cutoffHz =
			model.initialDampingHz +
			(model.tailDampingHz - model.initialDampingHz) * Math.pow(progress, 0.75)
		const lpCoeff = 1 - Math.exp((-2 * Math.PI * cutoffHz) / sr)

		// 双高斯近似白噪声 (三均匀分布均值，峰值自然圆润)
		const whiteL = (randL() + randL() + randL()) * 0.6667 - 1.0
		const whiteR = (randR() + randR() + randR()) * 0.6667 - 1.0

		lpStateL += lpCoeff * (whiteL - lpStateL)
		lpStateR += lpCoeff * (whiteR - lpStateR)

		const dampedL = lpStateL * decayEnv
		const dampedR = lpStateR * decayEnv

		hpPrevOutL = hpAlpha * (hpPrevOutL + dampedL - hpPrevInL)
		hpPrevInL = dampedL
		hpPrevOutR = hpAlpha * (hpPrevOutR + dampedR - hpPrevInR)
		hpPrevInR = dampedR

		left[i] = hpPrevOutL
		right[i] = hpPrevOutR
	}

	// 叠加不对称物理早期反射簇（经过短三角窗微柔化避免尖锐脉冲毛刺）
	const injectEarlyTaps = (
		buf: Float32Array,
		taps: Array<[number, number]>,
	) => {
		const spread = Math.max(2, Math.floor(sr * 0.0008))
		for (const [tapSec, amp] of taps) {
			const center = Math.floor(tapSec * sr)
			for (let k = -spread; k <= spread; k++) {
				const idx = center + k
				if (idx >= 0 && idx < buf.length) {
					const weight = 1 - Math.abs(k) / (spread + 1)
					buf[idx] += amp * weight * 0.35
				}
			}
		}
	}

	injectEarlyTaps(left, model.earlyTapsL)
	injectEarlyTaps(right, model.earlyTapsR)

	// 末端 25ms 余弦窗平滑收尾，彻底杜绝截断噪声
	const fadeOutLen = Math.min(totalSamples, Math.floor(sr * 0.025))
	for (let k = 0; k < fadeOutLen; k++) {
		const idx = totalSamples - fadeOutLen + k
		const w = 0.5 * (1 + Math.cos((Math.PI * k) / fadeOutLen))
		left[idx] *= w
		right[idx] *= w
	}

	// 统一 RMS 能量归一化，确保切换不同空间时响度平稳
	let sumSq = 0
	for (let i = 0; i < totalSamples; i++) {
		sumSq += left[i]! * left[i]! + right[i]! * right[i]!
	}
	const currentRms = Math.sqrt(sumSq / (totalSamples * 2))
	if (currentRms > 1e-6) {
		const scale = model.targetRms / currentRms
		for (let i = 0; i < totalSamples; i++) {
			left[i] = Math.max(-0.98, Math.min(0.98, left[i]! * scale))
			right[i] = Math.max(-0.98, Math.min(0.98, right[i]! * scale))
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
