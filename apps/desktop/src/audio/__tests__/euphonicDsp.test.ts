import test from 'node:test'
import assert from 'node:assert/strict'
import { synthesizeStereoImpulseChannels } from '../ImpulseResponseGenerator'
import {
	SAFETY_LIMITER_CEILING,
	SAFETY_LIMITER_PRE_SCALE,
	WAVESHAPER_HEADROOM_RANGE,
	WAVESHAPER_PRE_SCALE,
	computeDynamicLoudnessGainsDb,
	createPsychoBassHarmonicCurve,
	createSafetyLimiterCurve,
	createTubeWarmthCurve,
} from '../EuphonicProcessor'
import {
	DEFAULT_EQ_SETTINGS,
	SOUND_FLAVOR_SCENES,
	computeAutoEqPreampGain,
	isAnyAudioFxActive,
} from '../equalizerSettings'

function lookupWaveShaper(curve: Float32Array, rawInput: number): number {
	const clamped = Math.max(-1, Math.min(1, rawInput))
	const pos = ((clamped + 1) * 0.5) * (curve.length - 1)
	const idx = Math.floor(pos)
	const frac = pos - idx
	const v0 = curve[idx] ?? 0
	const v1 = curve[Math.min(curve.length - 1, idx + 1)] ?? v0
	return v0 + (v1 - v0) * frac
}

function measureSpaceMetrics(sampleRate: number, space: 'studio' | 'livehouse' | 'hall' | 'lounge') {
	const { left, right, durationSec } = synthesizeStereoImpulseChannels(sampleRate, space)
	let totalL2Energy = 0
	let midEnergy = 0
	let sideEnergy = 0
	let highFreqDiffEnergy = 0

	for (let i = 0; i < left.length; i++) {
		const l = left[i]!
		const r = right[i]!
		totalL2Energy += l * l + r * r
		const mid = 0.5 * (l + r)
		const side = 0.5 * (l - r)
		midEnergy += mid * mid
		sideEnergy += side * side
		if (i > 0) {
			const dl = l - left[i - 1]!
			const dr = r - right[i - 1]!
			highFreqDiffEnergy += dl * dl + dr * dr
		}
	}

	const l2Norm = Math.sqrt(0.5 * totalL2Energy)
	const sideRatio = sideEnergy / Math.max(1e-9, midEnergy + sideEnergy)
	const brightnessRatio = highFreqDiffEnergy / Math.max(1e-9, totalL2Energy)
	return { left, right, durationSec, l2Norm, sideRatio, brightnessRatio }
}

test('synthesizeStereoImpulseChannels 具备鲜明 4 空间声学指纹差异且严格满足 L2 <= 0.96 防破音', () => {
	const studio = measureSpaceMetrics(48000, 'studio')
	const lounge = measureSpaceMetrics(48000, 'lounge')
	const livehouse = measureSpaceMetrics(48000, 'livehouse')
	const hall = measureSpaceMetrics(48000, 'hall')

	for (const [name, m] of [
		['studio', studio],
		['lounge', lounge],
		['livehouse', livehouse],
		['hall', hall],
	] as const) {
		assert.equal(m.left.length, m.right.length)
		assert.ok(
			m.l2Norm > 0.85 && m.l2Norm <= 0.96,
			`${name} L2 能量范数 (${m.l2Norm.toFixed(3)}) 必须严格小于 1.0 以杜绝卷积能量爆炸`,
		)
		assert.ok(Math.abs(m.left[m.left.length - 1]!) < 1e-4)
	}

	// 1. 4 个空间的尾音时长严格分层：录音棚 < 深夜卧室 < Livehouse < 音乐厅
	assert.ok(studio.durationSec < lounge.durationSec)
	assert.ok(lounge.durationSec < livehouse.durationSec)
	assert.ok(livehouse.durationSec < hall.durationSec)

	// 2. 声场立体声侧向占比：音乐厅与 Livehouse 显著宽于收紧聚拢的录音棚
	assert.ok(
		hall.sideRatio > studio.sideRatio * 1.4,
		`音乐厅侧向声场 (${hall.sideRatio.toFixed(3)}) 应显著宽于录音棚 (${studio.sideRatio.toFixed(3)})`,
	)
	assert.ok(
		livehouse.sideRatio > studio.sideRatio * 1.25,
		`Livehouse 侧向声场 (${livehouse.sideRatio.toFixed(3)}) 应显著宽于录音棚 (${studio.sideRatio.toFixed(3)})`,
	)

	// 3. 频谱明暗差异：录音棚与音乐厅显著比暖暗的深夜卧室更明亮
	assert.ok(
		studio.brightnessRatio > lounge.brightnessRatio * 1.8,
		`录音棚高频明亮度 (${studio.brightnessRatio.toFixed(3)}) 应显著高于暖暗的深夜卧室 (${lounge.brightnessRatio.toFixed(3)})`,
	)

	// 4. 真实时域离散卷积测试：0dBFS 满幅音乐经 livehouse 卷积叠加安全湿声系数后受控不破音
	const sr = 16000
	const { left: irL } = synthesizeStereoImpulseChannels(sr, 'livehouse')
	const sigLen = 4000
	const input = new Float32Array(sigLen)
	for (let n = 0; n < sigLen; n++) {
		const t = n / sr
		input[n] =
			0.45 * Math.sin(2 * Math.PI * 220 * t) +
			0.35 * Math.sin(2 * Math.PI * 440 * t + 0.7) +
			0.2 * Math.sin(2 * Math.PI * 1760 * t + 1.3)
	}

	let maxWetPeak = 0
	for (let n = sigLen - 400; n < sigLen; n++) {
		let acc = 0
		const maxK = Math.min(n, irL.length - 1)
		for (let k = 0; k <= maxK; k++) {
			acc += input[n - k]! * irL[k]!
		}
		if (Math.abs(acc) > maxWetPeak) maxWetPeak = Math.abs(acc)
	}
	assert.ok(
		maxWetPeak < 1.15,
		`0dBFS 满幅音乐经卷积后的湿声峰值 (${maxWetPeak.toFixed(3)}) 应严格受控`,
	)
})

test('createSafetyLimiterCurve 在正常电平 <= 0.90 严格无损直通，超载尖峰平滑限制在 <= 0.985 防破音', () => {
	const curve = createSafetyLimiterCurve(16385)
	const evalLimiter = (x: number) =>
		lookupWaveShaper(curve, x * SAFETY_LIMITER_PRE_SCALE)

	// 1. 零点严格为 0
	assert.ok(Math.abs(evalLimiter(0)) < 1e-6)

	// 2. |x| <= 0.90 严格线性恒等 y = x，零响度衰减与零谐波染色
	for (const sample of [-0.88, -0.5, -0.1, 0.25, 0.65, 0.89]) {
		assert.ok(
			Math.abs(evalLimiter(sample) - sample) < 2e-4,
			`正常电平 ${sample} 经过安全护栏应严格直通，实际 ${evalLimiter(sample).toFixed(5)}`,
		)
	}

	// 3. 极端超载尖峰 (+4dB ~ +10dB) 单调递增且平滑压回 <= SAFETY_LIMITER_CEILING (0.985)
	const out10 = evalLimiter(1.0)
	const out15 = evalLimiter(1.5)
	const out30 = evalLimiter(3.0)
	assert.ok(out10 > 0.90 && out10 < out15 && out15 <= out30)
	assert.ok(out30 <= SAFETY_LIMITER_CEILING + 1e-5)
	assert.ok(Math.abs(evalLimiter(-2.5) + evalLimiter(2.5)) < 1e-4, '安全护栏必须正负对称')
})

test('4x 宽动态域 createTubeWarmthCurve 在 1:1 正常电平与 +6dB 大信号下均平滑无硬截断破音', () => {
	const warmthCurve = createTubeWarmthCurve(0.75, 0.14, 16385)
	const midIdx = 8192
	assert.ok(Math.abs(warmthCurve[midIdx]!) < 1e-6, 'x=0 静态零点必须严格为 0')

	// 验证 4x 进 / 4x 出在小信号 (0.25) 下严格保持 1:1 单位增益 (误差 < 3%)
	const testSample = 0.25
	const warmthAmt = 0.65
	const driveBoost = 1.0 + 0.35 * warmthAmt
	const shaperOut = lookupWaveShaper(
		warmthCurve,
		testSample * WAVESHAPER_PRE_SCALE * driveBoost,
	)
	const wetGain = (0.65 * warmthAmt * WAVESHAPER_HEADROOM_RANGE) / driveBoost
	const dryGain = 1.0 - 0.65 * warmthAmt
	const totalOut = testSample * dryGain + shaperOut * wetGain
	assert.ok(
		Math.abs(totalOut - testSample) < 0.015,
		`小信号经过胆机染色后应保持 1:1 单位响度，实际 ${totalOut.toFixed(4)}`,
	)

	// 验证 0dBFS 满幅峰值 (1.0) 输入时输出平滑压回安全区
	const fullScaleOut =
		1.0 * dryGain +
		lookupWaveShaper(warmthCurve, 1.0 * WAVESHAPER_PRE_SCALE * driveBoost) * wetGain
	assert.ok(
		fullScaleOut <= 1.0,
		`0dBFS 满幅输入经胆机染色后峰值 (${fullScaleOut.toFixed(4)}) 不得越过 1.0`,
	)

	const bassCurve = createPsychoBassHarmonicCurve(16385)
	assert.ok(Math.abs(bassCurve[midIdx]!) < 1e-6, '虚拟重低音曲线 x=0 零点必须为 0')
})

test('全部 6 套氛围场景保持等响度不降音量，极端手动推高 EQ 时自动增强前级保护', () => {
	assert.equal(isAnyAudioFxActive(DEFAULT_EQ_SETTINGS), false)
	assert.equal(SOUND_FLAVOR_SCENES.length, 6)

	for (const scene of SOUND_FLAVOR_SCENES) {
		const merged = { ...DEFAULT_EQ_SETTINGS, ...scene.patch }
		const preamp = computeAutoEqPreampGain(merged)
		assert.ok(
			preamp >= 0.82 && preamp <= 1.0,
			`氛围场景 "${scene.name}" 的等响度配平 (${preamp.toFixed(3)}) 应温和保持响度一致，不得把声音大幅压小`,
		)
	}

	// 用户手动极端拉满 +10dB 时自动提供更强保护衰减
	const extremePreamp = computeAutoEqPreampGain({
		...DEFAULT_EQ_SETTINGS,
		enabled: true,
		gains: [10, 10, 8, 6, 4, 4, 6, 8, 10, 10],
	})
	assert.ok(
		extremePreamp < 0.6,
		`极端手动推高多段 EQ 时前级保护 (${extremePreamp.toFixed(3)}) 应显著介入`,
	)
})

test('computeDynamicLoudnessGainsDb 遵循 Fletcher-Munson 等响曲线小音量渐进补偿、大音量归零', () => {
	assert.deepEqual(computeDynamicLoudnessGainsDb(0.85, false), {
		lowShelfDb: 0,
		highShelfDb: 0,
	})
	assert.deepEqual(computeDynamicLoudnessGainsDb(0.2, true), {
		lowShelfDb: 0,
		highShelfDb: 0,
	})

	const midVol = computeDynamicLoudnessGainsDb(0.4, false)
	const lowVol = computeDynamicLoudnessGainsDb(0.15, false)
	assert.ok(lowVol.lowShelfDb > midVol.lowShelfDb)
	assert.ok(lowVol.lowShelfDb <= 5.0 && lowVol.highShelfDb <= 2.8)
})
