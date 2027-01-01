import test from 'node:test'
import assert from 'node:assert/strict'
import { synthesizeStereoImpulseChannels } from '../ImpulseResponseGenerator'
import {
	computeDynamicLoudnessGainsDb,
	createPsychoBassHarmonicCurve,
	createTubeWarmthCurve,
} from '../EuphonicProcessor'
import {
	DEFAULT_EQ_SETTINGS,
	SOUND_FLAVOR_SCENES,
	isAnyAudioFxActive,
} from '../equalizerSettings'

test('synthesizeStereoImpulseChannels 合成双耳去相关、无 NaN 且尾端平滑衰减的立体声脉冲响应', () => {
	const spaces = ['studio', 'livehouse', 'hall', 'lounge'] as const
	for (const space of spaces) {
		const { left, right, durationSec } = synthesizeStereoImpulseChannels(48000, space)
		assert.ok(durationSec > 0.4)
		assert.equal(left.length, right.length)

		let diffEnergy = 0
		let headEnergy = 0
		let tailEnergy = 0
		const n = left.length

		for (let i = 0; i < n; i++) {
			const l = left[i]!
			const r = right[i]!
			assert.ok(Number.isFinite(l) && Math.abs(l) <= 1.0)
			assert.ok(Number.isFinite(r) && Math.abs(r) <= 1.0)
			diffEnergy += (l - r) * (l - r)

			if (i >= Math.floor(n * 0.05) && i < Math.floor(n * 0.25)) {
				headEnergy += l * l + r * r
			} else if (i >= Math.floor(n * 0.8)) {
				tailEnergy += l * l + r * r
			}
		}

		assert.ok(diffEnergy > 0.01, `${space} 左右声道必须具备双耳去相关立体声差异`)
		assert.ok(headEnergy > tailEnergy * 4, `${space} 混响能量应随时间呈自然衰减`)
		assert.ok(Math.abs(left[n - 1]!) < 1e-4, `${space} 尾端必须余弦收尾无截断爆音`)
	}
})

test('createTubeWarmthCurve 与 createPsychoBassHarmonicCurve 零点无直流偏移且具备偶次谐波非对称性', () => {
	const warmth = createTubeWarmthCurve(1.65, 0.16, 8193) // 奇数采样点使中点精确对应 x = 0
	const midIdx = 4096
	assert.ok(Math.abs(warmth[midIdx]!) < 1e-6, 'x=0 处静态输出必须校准归零以防直流偏置')

	// 验证正负半周存在偶次谐波非对称性 (|f(+0.5)| !== |f(-0.5)|)
	const posHalf = warmth[midIdx + 2048]!
	const negHalf = warmth[midIdx - 2048]!
	assert.ok(Math.abs(Math.abs(posHalf) - Math.abs(negHalf)) > 0.02)

	for (const v of warmth) {
		assert.ok(Number.isFinite(v) && v >= -1.0001 && v <= 1.0001)
	}

	const bassCurve = createPsychoBassHarmonicCurve(4097)
	for (const v of bassCurve) {
		assert.ok(Number.isFinite(v) && v >= -1.0 && v <= 1.0)
	}
})

test('computeDynamicLoudnessGainsDb 遵循 Fletcher-Munson 等响曲线小音量渐进补偿、大音量归零', () => {
	// 大音量 >= 75% 无补偿
	assert.deepEqual(computeDynamicLoudnessGainsDb(0.85, false), {
		lowShelfDb: 0,
		highShelfDb: 0,
	})
	assert.deepEqual(computeDynamicLoudnessGainsDb(0.75, false), {
		lowShelfDb: 0,
		highShelfDb: 0,
	})

	// 静音无补偿
	assert.deepEqual(computeDynamicLoudnessGainsDb(0.2, true), {
		lowShelfDb: 0,
		highShelfDb: 0,
	})

	// 40% 中小音量适度补偿，15% 深夜极小音量补偿更明显
	const midVol = computeDynamicLoudnessGainsDb(0.4, false)
	const lowVol = computeDynamicLoudnessGainsDb(0.15, false)
	assert.ok(midVol.lowShelfDb > 1.5 && midVol.highShelfDb > 0.8)
	assert.ok(lowVol.lowShelfDb > midVol.lowShelfDb)
	assert.ok(lowVol.highShelfDb > midVol.highShelfDb)
	assert.ok(lowVol.lowShelfDb <= 5.5 && lowVol.highShelfDb <= 3.0)
})

test('isAnyAudioFxActive 与一键听感氛围场景状态判断准确', () => {
	assert.equal(isAnyAudioFxActive(DEFAULT_EQ_SETTINGS), false)
	assert.equal(
		isAnyAudioFxActive({ ...DEFAULT_EQ_SETTINGS, tubeWarmth: 0.35 }),
		true,
	)
	assert.equal(
		isAnyAudioFxActive({ ...DEFAULT_EQ_SETTINGS, dynamicLoudnessEnabled: true }),
		true,
	)
	assert.equal(SOUND_FLAVOR_SCENES.length, 6)
})
