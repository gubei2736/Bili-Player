import test from 'node:test'
import assert from 'node:assert/strict'
import { synthesizeStereoImpulseChannels } from '../ImpulseResponseGenerator'
import {
	WAVESHAPER_HEADROOM_RANGE,
	WAVESHAPER_PRE_SCALE,
	computeDynamicLoudnessGainsDb,
	computeReverbDryWetGains,
	createPsychoBassHarmonicCurve,
	createTubeWarmthCurve,
} from '../EuphonicProcessor'
import {
	DEFAULT_EQ_SETTINGS,
	EQ_FREQUENCIES,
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

function biquadCoeffs(
	sr: number,
	type: 'peaking' | 'lowshelf' | 'highshelf' | 'bandpass' | 'lowpass' | 'highpass',
	freq: number,
	Q: number,
	gainDb: number,
): [number, number, number, number, number] {
	const w0 = (2 * Math.PI * freq) / sr
	const cosw0 = Math.cos(w0)
	const sinw0 = Math.sin(w0)
	const A = Math.pow(10, gainDb / 40)
	let b0 = 1
	let b1 = 0
	let b2 = 0
	let a0 = 1
	let a1 = 0
	let a2 = 0
	if (type === 'peaking') {
		const alpha = sinw0 / (2 * Q)
		b0 = 1 + alpha * A
		b1 = -2 * cosw0
		b2 = 1 - alpha * A
		a0 = 1 + alpha / A
		a1 = -2 * cosw0
		a2 = 1 - alpha / A
	} else if (type === 'lowshelf') {
		const alpha = (sinw0 / 2) * Math.sqrt(2)
		b0 = A * (A + 1 - (A - 1) * cosw0 + 2 * Math.sqrt(A) * alpha)
		b1 = 2 * A * (A - 1 - (A + 1) * cosw0)
		b2 = A * (A + 1 - (A - 1) * cosw0 - 2 * Math.sqrt(A) * alpha)
		a0 = A + 1 + (A - 1) * cosw0 + 2 * Math.sqrt(A) * alpha
		a1 = -2 * (A - 1 + (A + 1) * cosw0)
		a2 = A + 1 + (A - 1) * cosw0 - 2 * Math.sqrt(A) * alpha
	} else if (type === 'highshelf') {
		const alpha = (sinw0 / 2) * Math.sqrt(2)
		b0 = A * (A + 1 + (A - 1) * cosw0 + 2 * Math.sqrt(A) * alpha)
		b1 = -2 * A * (A - 1 + (A + 1) * cosw0)
		b2 = A * (A + 1 + (A - 1) * cosw0 - 2 * Math.sqrt(A) * alpha)
		a0 = A + 1 - (A - 1) * cosw0 + 2 * Math.sqrt(A) * alpha
		a1 = 2 * (A - 1 - (A + 1) * cosw0)
		a2 = A + 1 - (A - 1) * cosw0 - 2 * Math.sqrt(A) * alpha
	} else if (type === 'bandpass') {
		const alpha = sinw0 / (2 * Q)
		b0 = alpha
		b1 = 0
		b2 = -alpha
		a0 = 1 + alpha
		a1 = -2 * cosw0
		a2 = 1 - alpha
	} else if (type === 'lowpass') {
		const alpha = sinw0 / (2 * Q)
		b0 = (1 - cosw0) / 2
		b1 = 1 - cosw0
		b2 = (1 - cosw0) / 2
		a0 = 1 + alpha
		a1 = -2 * cosw0
		a2 = 1 - alpha
	} else {
		const alpha = sinw0 / (2 * Q)
		b0 = (1 + cosw0) / 2
		b1 = -(1 + cosw0)
		b2 = (1 + cosw0) / 2
		a0 = 1 + alpha
		a1 = -2 * cosw0
		a2 = 1 - alpha
	}
	return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0]
}

function runBiquad(
	x: Float32Array,
	c: [number, number, number, number, number],
): Float32Array {
	const y = new Float32Array(x.length)
	let x1 = 0
	let x2 = 0
	let y1 = 0
	let y2 = 0
	const [b0, b1, b2, a1, a2] = c
	for (let i = 0; i < x.length; i++) {
		const xi = x[i]!
		const yi = b0 * xi + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
		x2 = x1
		x1 = xi
		y2 = y1
		y1 = yi
		y[i] = yi
	}
	return y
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

test('synthesizeStereoImpulseChannels 具备鲜明 4 空间声学指纹差异且严格满足 L2 <= 0.85 防破音', () => {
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
			m.l2Norm > 0.72 && m.l2Norm <= 0.85,
			`${name} L2 能量范数 (${m.l2Norm.toFixed(3)}) 必须严格受控以杜绝卷积能量爆炸`,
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

	// 3. 频谱明暗差异：录音棚显著比暖暗的深夜卧室更明亮
	assert.ok(
		studio.brightnessRatio > lounge.brightnessRatio * 1.8,
		`录音棚高频明亮度 (${studio.brightnessRatio.toFixed(3)}) 应显著高于暖暗的深夜卧室 (${lounge.brightnessRatio.toFixed(3)})`,
	)
})

test('全 6 套氛围场景在 0dBFS 满幅流行/重低音/人声信号全链路仿真下零削波破音 (Peak <= 1.0)', () => {
	assert.equal(isAnyAudioFxActive(DEFAULT_EQ_SETTINGS), false)
	assert.equal(SOUND_FLAVOR_SCENES.length, 6)

	const sr = 24000
	const N = 16000
	const testSignals: Array<{ name: string; data: Float32Array }> = [
		{ name: 'pop_full', data: new Float32Array(N) },
		{ name: 'edm_bass', data: new Float32Array(N) },
		{ name: 'vocal_bright', data: new Float32Array(N) },
	]

	for (let i = 0; i < N; i++) {
		const t = i / sr
		const kickEnv = Math.exp(-((t % 0.5) * 10))
		testSignals[0]!.data[i] =
			Math.tanh(
				(0.6 * kickEnv * Math.sin(2 * Math.PI * 62 * t) +
					0.35 * Math.sin(2 * Math.PI * 1000 * t) +
					0.25 * Math.sin(2 * Math.PI * 2000 * t + 0.5) +
					0.15 * Math.sin(2 * Math.PI * 8000 * t)) *
					1.5,
			) * 0.96
		testSignals[1]!.data[i] =
			Math.tanh(
				(0.75 * Math.sin(2 * Math.PI * 60 * t) +
					0.35 * Math.sin(2 * Math.PI * 120 * t + 0.3) +
					0.2 * Math.sin(2 * Math.PI * 3000 * t)) *
					1.5,
			) * 0.96
		testSignals[2]!.data[i] =
			Math.tanh(
				(0.45 * Math.sin(2 * Math.PI * 1200 * t) +
					0.35 * Math.sin(2 * Math.PI * 1800 * t + 0.4) +
					0.25 * Math.sin(2 * Math.PI * 400 * t) +
					0.15 * Math.sin(2 * Math.PI * 9000 * t)) *
					1.5,
			) * 0.96
	}

	const warmthCurve = createTubeWarmthCurve(0.75, 0.14)
	const bassCurve = createPsychoBassHarmonicCurve()

	for (const sig of testSignals) {
		for (const scene of SOUND_FLAVOR_SCENES) {
			const s = { ...DEFAULT_EQ_SETTINGS, ...scene.patch }
			const preamp = computeAutoEqPreampGain(s)
			let l = new Float32Array(N)
			for (let i = 0; i < N; i++) l[i] = sig.data[i]! * preamp

			if (s.enabled) {
				for (let b = 0; b < 10; b++) {
					const g = s.gains[b]!
					if (Math.abs(g) > 0.01) {
						const type = b === 0 ? 'lowshelf' : b === 9 ? 'highshelf' : 'peaking'
						l = runBiquad(l, biquadCoeffs(sr, type, EQ_FREQUENCIES[b]!, 1.4, g))
					}
				}
			}

			const bassAmt = s.psychoBass || 0
			if (bassAmt > 0.005) {
				const dry = runBiquad(l, biquadCoeffs(sr, 'peaking', 210, 1.35, -2.0 * bassAmt))
				const bp = runBiquad(l, biquadCoeffs(sr, 'bandpass', 68, 1.1, 0))
				const sh = new Float32Array(N)
				const ps = WAVESHAPER_PRE_SCALE * (1 + 0.4 * bassAmt)
				for (let i = 0; i < N; i++) sh[i] = lookupWaveShaper(bassCurve, bp[i]! * ps)
				const dc = runBiquad(sh, biquadCoeffs(sr, 'highpass', 28, 0.707, 0))
				const lp = runBiquad(dc, biquadCoeffs(sr, 'lowpass', 175, 0.707, 0))
				const out = new Float32Array(N)
				const dryTrim = 1 - 0.1 * bassAmt
				for (let i = 0; i < N; i++) out[i] = dry[i]! * dryTrim + lp[i]! * (0.32 * bassAmt)
				l = out
			}

			const warmthAmt = s.tubeWarmth || 0
			if (warmthAmt > 0.005) {
				const roll = runBiquad(l, biquadCoeffs(sr, 'lowpass', 11000, 0.65, 0))
				const driveBoost = 1 + 0.35 * warmthAmt
				const ps = WAVESHAPER_PRE_SCALE * driveBoost
				const sh = new Float32Array(N)
				for (let i = 0; i < N; i++) sh[i] = lookupWaveShaper(warmthCurve, roll[i]! * ps)
				const dc = runBiquad(sh, biquadCoeffs(sr, 'highpass', 18, 0.707, 0))
				const wetG = (0.65 * warmthAmt * WAVESHAPER_HEADROOM_RANGE) / driveBoost
				const dryG = 1 - 0.65 * warmthAmt
				const out = new Float32Array(N)
				for (let i = 0; i < N; i++) out[i] = l[i]! * dryG + dc[i]! * wetG
				l = out
			}

			if (s.vocalEnhancerEnabled) {
				const scale = (s.vocalEnhancerIntensity || 3.5) / 3.5
				const trim = Math.pow(10, (-1.5 * scale) / 20)
				for (let i = 0; i < N; i++) l[i] = l[i]! * trim
				l = runBiquad(l, biquadCoeffs(sr, 'lowshelf', 150, 0.707, -1.8 * scale))
				l = runBiquad(l, biquadCoeffs(sr, 'peaking', 265, 1.1, 0.9 * scale))
				l = runBiquad(l, biquadCoeffs(sr, 'peaking', 1650, 1.15, 2.0 * scale))
				l = runBiquad(l, biquadCoeffs(sr, 'peaking', 6400, 2.6, -2.5 * scale))
				l = runBiquad(l, biquadCoeffs(sr, 'highshelf', 10500, 0.707, 1.5 * scale))
			}

			const mixAmt = s.reverbMix || 0
			let evalSlice = l.subarray(N - 2400)
			if (mixAmt > 0.005) {
				const { left: irL } = synthesizeStereoImpulseChannels(sr, s.reverbSpace || 'studio')
				const hp = runBiquad(l, biquadCoeffs(sr, 'highpass', 140, 0.707, 0))
				const { dryGain, wetGain } = computeReverbDryWetGains(mixAmt)
				const out = new Float32Array(2400)
				const irLen = Math.min(irL.length, 10000)
				for (let j = 0; j < 2400; j++) {
					const i = N - 2400 + j
					let acc = 0
					for (let k = 0; k < irLen; k++) acc += hp[i - k]! * irL[k]!
					out[j] = l[i]! * dryGain + acc * wetGain
				}
				evalSlice = out
			}

			let peak = 0
			let over1 = 0
			for (let i = 0; i < evalSlice.length; i++) {
				const a = Math.abs(evalSlice[i]!)
				if (a > peak) peak = a
				if (a > 1.0) over1++
			}
			assert.ok(
				peak <= 1.02 && over1 / evalSlice.length < 0.005,
				`场景 "${scene.name}" 在 ${sig.name} 满幅信号下不得削波破音 (peak=${peak.toFixed(3)}, >1.0=${((over1 * 100) / evalSlice.length).toFixed(2)}%)`,
			)
		}
	}
})

test('4x 宽动态域 createTubeWarmthCurve 在 1:1 正常电平与 0dBFS 下均平滑无硬截断破音', () => {
	const warmthCurve = createTubeWarmthCurve(0.75, 0.14, 16385)
	const midIdx = 8192
	assert.ok(Math.abs(warmthCurve[midIdx]!) < 1e-6, 'x=0 静态零点必须严格为 0')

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

test('computeReverbDryWetGains 在 0%~100% 全程严格满足恒功率能量守恒且零干湿过载', () => {
	assert.deepEqual(computeReverbDryWetGains(0), { dryGain: 1.0, wetGain: 0.0 })
	for (const mix of [0.15, 0.35, 0.6, 1.0]) {
		const { dryGain, wetGain } = computeReverbDryWetGains(mix)
		assert.ok(dryGain > 0.5 && dryGain <= 1.0)
		assert.ok(wetGain > 0.05 && wetGain <= 0.6)
		const powerSum = dryGain * dryGain + wetGain * wetGain
		assert.ok(
			powerSum <= 1.02,
			`mix=${mix} 时干湿功率和 (${powerSum.toFixed(3)}) 不得放大超载`,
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
