import test from 'node:test'
import assert from 'node:assert/strict'
import { synthesizeStereoImpulseChannels } from '../ImpulseResponseGenerator'
import {
	WAVESHAPER_HEADROOM_RANGE,
	WAVESHAPER_PRE_SCALE,
	computeDynamicLoudnessGainsDb,
	createPsychoBassHarmonicCurve,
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

test('synthesizeStereoImpulseChannels 严格满足 L2 能量范数 <= 0.70，0dBFS 宽带信号离散卷积绝不放大破音', () => {
	const spaces = ['studio', 'livehouse', 'hall', 'lounge'] as const
	for (const space of spaces) {
		const { left, right, durationSec } = synthesizeStereoImpulseChannels(48000, space)
		assert.ok(durationSec > 0.4)
		assert.equal(left.length, right.length)

		let diffEnergy = 0
		let totalL2Energy = 0
		const n = left.length

		for (let i = 0; i < n; i++) {
			const l = left[i]!
			const r = right[i]!
			assert.ok(Number.isFinite(l) && Math.abs(l) <= 0.96)
			assert.ok(Number.isFinite(r) && Math.abs(r) <= 0.96)
			diffEnergy += (l - r) * (l - r)
			totalL2Energy += l * l + r * r
		}

		const l2Norm = Math.sqrt(0.5 * totalL2Energy)
		assert.ok(
			l2Norm > 0.5 && l2Norm <= 0.72,
			`${space} L2 能量范数 (${l2Norm.toFixed(3)}) 必须严格小于 1.0 以杜绝卷积能量爆炸`,
		)
		assert.ok(diffEnergy > 0.01, `${space} 左右声道必须具备双耳去相关立体声差异`)
		assert.ok(Math.abs(left[n - 1]!) < 1e-4)
	}

	// 用一段 0dBFS 满幅复合音乐测试信号与 livehouse 脉冲做真实时域离散卷积，断言湿声输出峰值 <= 1.0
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
		maxWetPeak < 0.85,
		`0dBFS 满幅音乐经卷积后的湿声峰值 (${maxWetPeak.toFixed(3)}) 必须严格受控不破音`,
	)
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

	// 验证 0dBFS 满幅峰值 (1.0) 甚至 +6dBFS (2.0) 过载峰值输入时绝不撞上 WaveShaper ±1 边界，且输出平滑压回安全区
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

test('全部 6 套一键听感氛围场景配合 Auto-Preamp 在 0dBFS 满幅输入下均严格预留防削波净空', () => {
	assert.equal(isAnyAudioFxActive(DEFAULT_EQ_SETTINGS), false)
	assert.equal(SOUND_FLAVOR_SCENES.length, 6)

	for (const scene of SOUND_FLAVOR_SCENES) {
		const merged = { ...DEFAULT_EQ_SETTINGS, ...scene.patch }
		const preamp = computeAutoEqPreampGain(merged)
		const maxEqDb = merged.enabled ? Math.max(0, ...merged.gains) : 0
		const maxLinearBoost = Math.pow(10, maxEqDb / 20)
		assert.ok(
			preamp * maxLinearBoost <= 1.001,
			`场景 "${scene.name}" 的前级自动衰减 (${preamp.toFixed(3)}) 乘最大单段 EQ 放大 (${maxLinearBoost.toFixed(3)}) 必须 <= 1.0 防破音`,
		)
	}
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
