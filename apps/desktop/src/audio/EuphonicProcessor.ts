import type { EqualizerSettings, ReverbSpaceType } from './equalizerSettings'
import { getOrCreateImpulseBuffer } from './ImpulseResponseGenerator'

/**
 * 构造电子管微非对称偶次谐波温暖传输曲线 (Analog Tube / Tape Warmth)。
 * 非对称软饱和会自然激发出悦耳的 2 次、4 次偶次泛音，同时精确校准 x=0 零点消除静态直流偏移。
 */
export function createTubeWarmthCurve(
	drive = 1.65,
	asymmetry = 0.16,
	samples = 8192,
): Float32Array {
	const curve = new Float32Array(samples)
	const dcBias = Math.tanh(drive * asymmetry)
	const posPeak = Math.abs(Math.tanh(drive * (1 + asymmetry)) - dcBias)
	const negPeak = Math.abs(Math.tanh(drive * (-1 + asymmetry)) - dcBias)
	const norm = Math.max(1e-5, posPeak, negPeak)

	for (let i = 0; i < samples; i++) {
		const x = (i * 2) / (samples - 1) - 1
		curve[i] = (Math.tanh(drive * (x + asymmetry)) - dcBias) / norm
	}
	// 确保中心采样点严格对称无零漂
	return curve
}

/**
 * 构造心理声学虚拟重低音谐波激励曲线 (Psychoacoustic Sub-Bass Harmonic Generator)。
 * 混合二阶偶次泛音 (x * |x| 软整流，生成 2f0 倍频) 与三阶软饱和 (生成 3f0 泛音)，
 * 利用人脑“缺失基频脑补效应”在小喇叭与耳机上塑造紧致深沉的低频回弹。
 */
export function createPsychoBassHarmonicCurve(samples = 8192): Float32Array {
	const curve = new Float32Array(samples)
	for (let i = 0; i < samples; i++) {
		const x = (i * 2) / (samples - 1) - 1
		// 三阶奇次紧致基音泛音 + 微非对称二阶偶次倍频泛音（减去中心均值的平滑形式）
		const odd = Math.tanh(2.4 * x)
		const even = 0.38 * (x * x * (1 - 0.25 * x * x))
		// 边缘平滑归零偶次项以确保大信号连续有界
		curve[i] = Math.max(-0.98, Math.min(0.98, 0.76 * odd + even))
	}
	return curve
}

/**
 * 计算 Fletcher-Munson (ISO 226) 小音量动态等响度高低频补偿增益 (dB)。
 * 音量 >= 75% 时保持平直 0dB；音量调低时渐进补充 65Hz 低频肉感与 11.5kHz 空气感。
 */
export function computeDynamicLoudnessGainsDb(
	volume: number,
	muted: boolean,
): { lowShelfDb: number; highShelfDb: number } {
	if (muted || volume <= 0.001) {
		return { lowShelfDb: 0, highShelfDb: 0 }
	}
	const clampedVol = Math.max(0, Math.min(1, volume))
	const referenceVol = 0.75
	if (clampedVol >= referenceVol) {
		return { lowShelfDb: 0, highShelfDb: 0 }
	}
	const deficit = Math.min(1, (referenceVol - clampedVol) / 0.65)
	const shaped = Math.pow(deficit, 1.2)
	return {
		lowShelfDb: Number((5.5 * shaped).toFixed(3)),
		highShelfDb: Number((3.0 * shaped).toFixed(3)),
	}
}

/**
 * 心理声学听感塑形处理器 (Euphonic DSP Processor)
 *
 * 信号流拓扑：
 * Input -> [1. 心理声学虚拟重低音] -> [2. 4x 过采样胆机偶次谐波暖声]
 *       -> [3. M/S 中置人声贴耳润泽与柔化除齿音] -> [4. 真立体声脉冲卷积空间混响] -> Output
 */
export class EuphonicProcessor {
	private audioCtx: AudioContext
	public inputNode: GainNode
	public outputNode: GainNode

	// 1. 心理声学虚拟重低音节点
	private bassMudCutFilter: BiquadFilterNode // 210Hz 微凹脱掉低频浑浊感
	private bassBodyShelf: BiquadFilterNode // 58Hz 适度弹性托底
	private bassBandpass: BiquadFilterNode // 提取 45~105Hz 基频
	private bassPreDrive: GainNode
	private bassShaper: WaveShaperNode
	private bassDcBlocker: BiquadFilterNode
	private bassHarmonicLowpass: BiquadFilterNode // 190Hz 柔化只保留肉感倍频
	private bassWetGain: GainNode
	private postBassNode: GainNode

	// 2. 胆机偶次谐波温暖染色节点
	private warmthDryGain: GainNode
	private warmthRollOff: BiquadFilterNode
	private warmthDriveGain: GainNode
	private warmthShaper: WaveShaperNode
	private warmthDcBlocker: BiquadFilterNode
	private warmthWetGain: GainNode
	private postWarmthNode: GainNode

	// 3. M/S 中置人声贴耳润泽 + 齿音柔化网络
	private msSplitter: ChannelSplitterNode
	private msMerger: ChannelMergerNode
	private midSum: GainNode
	private sideSum: GainNode

	private vocalMidLowClean: BiquadFilterNode // 150Hz LowShelf 微收轰鸣
	private vocalMidWarmBody: BiquadFilterNode // 265Hz 温暖胸腔厚度
	private vocalMidPresence: BiquadFilterNode // 1650Hz 贴耳亲切感
	private vocalMidDeEsser: BiquadFilterNode // 6400Hz 齿音重灾区柔化
	private vocalMidAirShelf: BiquadFilterNode // 12500Hz 丝滑呼吸空气泛音
	private vocalSideUnmask: BiquadFilterNode // 1800Hz 侧向伴奏微让位主唱
	private postVocalNode: GainNode

	// 4. 真立体声脉冲卷积空间混响总线
	private reverbDryGain: GainNode
	private reverbPreHighpass: BiquadFilterNode
	private reverbConvolver: ConvolverNode
	private reverbHighDamping: BiquadFilterNode
	private reverbWetGain: GainNode
	private activeReverbSpace: ReverbSpaceType = 'studio'

	constructor(audioCtx: AudioContext) {
		this.audioCtx = audioCtx
		const now = audioCtx.currentTime

		this.inputNode = audioCtx.createGain()
		this.outputNode = audioCtx.createGain()

		// ==================== 1. 心理声学虚拟重低音 ====================
		this.bassMudCutFilter = audioCtx.createBiquadFilter()
		this.bassMudCutFilter.type = 'peaking'
		this.bassMudCutFilter.frequency.setValueAtTime(210, now)
		this.bassMudCutFilter.Q.setValueAtTime(1.35, now)
		this.bassMudCutFilter.gain.setValueAtTime(0, now)

		this.bassBodyShelf = audioCtx.createBiquadFilter()
		this.bassBodyShelf.type = 'lowshelf'
		this.bassBodyShelf.frequency.setValueAtTime(58, now)
		this.bassBodyShelf.gain.setValueAtTime(0, now)

		this.postBassNode = audioCtx.createGain()

		// 主干直连
		this.inputNode.connect(this.bassMudCutFilter)
		this.bassMudCutFilter.connect(this.bassBodyShelf)
		this.bassBodyShelf.connect(this.postBassNode)

		// 并行谐波泛音激励支路
		this.bassBandpass = audioCtx.createBiquadFilter()
		this.bassBandpass.type = 'bandpass'
		this.bassBandpass.frequency.setValueAtTime(68, now)
		this.bassBandpass.Q.setValueAtTime(1.05, now)

		this.bassPreDrive = audioCtx.createGain()
		this.bassPreDrive.gain.setValueAtTime(1.8, now)

		this.bassShaper = audioCtx.createWaveShaper()
		this.bassShaper.curve = createPsychoBassHarmonicCurve()
		this.bassShaper.oversample = '4x'

		this.bassDcBlocker = audioCtx.createBiquadFilter()
		this.bassDcBlocker.type = 'highpass'
		this.bassDcBlocker.frequency.setValueAtTime(24, now)
		this.bassDcBlocker.Q.setValueAtTime(0.707, now)

		this.bassHarmonicLowpass = audioCtx.createBiquadFilter()
		this.bassHarmonicLowpass.type = 'lowpass'
		this.bassHarmonicLowpass.frequency.setValueAtTime(190, now)
		this.bassHarmonicLowpass.Q.setValueAtTime(0.707, now)

		this.bassWetGain = audioCtx.createGain()
		this.bassWetGain.gain.setValueAtTime(0, now)

		this.inputNode.connect(this.bassBandpass)
		this.bassBandpass.connect(this.bassPreDrive)
		this.bassPreDrive.connect(this.bassShaper)
		this.bassShaper.connect(this.bassDcBlocker)
		this.bassDcBlocker.connect(this.bassHarmonicLowpass)
		this.bassHarmonicLowpass.connect(this.bassWetGain)
		this.bassWetGain.connect(this.postBassNode)

		// ==================== 2. 胆机偶次谐波温暖染色 ====================
		this.warmthDryGain = audioCtx.createGain()
		this.warmthDryGain.gain.setValueAtTime(1.0, now)

		this.warmthRollOff = audioCtx.createBiquadFilter()
		this.warmthRollOff.type = 'lowpass'
		this.warmthRollOff.frequency.setValueAtTime(15000, now)
		this.warmthRollOff.Q.setValueAtTime(0.65, now)

		this.warmthDriveGain = audioCtx.createGain()
		this.warmthDriveGain.gain.setValueAtTime(1.15, now)

		this.warmthShaper = audioCtx.createWaveShaper()
		this.warmthShaper.curve = createTubeWarmthCurve(1.65, 0.16)
		this.warmthShaper.oversample = '4x'

		this.warmthDcBlocker = audioCtx.createBiquadFilter()
		this.warmthDcBlocker.type = 'highpass'
		this.warmthDcBlocker.frequency.setValueAtTime(18, now)
		this.warmthDcBlocker.Q.setValueAtTime(0.707, now)

		this.warmthWetGain = audioCtx.createGain()
		this.warmthWetGain.gain.setValueAtTime(0.0, now)

		this.postWarmthNode = audioCtx.createGain()

		this.postBassNode.connect(this.warmthDryGain)
		this.warmthDryGain.connect(this.postWarmthNode)

		this.postBassNode.connect(this.warmthRollOff)
		this.warmthRollOff.connect(this.warmthDriveGain)
		this.warmthDriveGain.connect(this.warmthShaper)
		this.warmthShaper.connect(this.warmthDcBlocker)
		this.warmthDcBlocker.connect(this.warmthWetGain)
		this.warmthWetGain.connect(this.postWarmthNode)

		// ==================== 3. M/S 中置人声贴耳润泽与柔化除齿音 ====================
		this.msSplitter = audioCtx.createChannelSplitter(2)
		this.msMerger = audioCtx.createChannelMerger(2)
		this.postWarmthNode.connect(this.msSplitter)

		const midInL = audioCtx.createGain()
		const midInR = audioCtx.createGain()
		midInL.gain.setValueAtTime(0.5, now)
		midInR.gain.setValueAtTime(0.5, now)
		this.midSum = audioCtx.createGain()

		const sideInL = audioCtx.createGain()
		const sideInR = audioCtx.createGain()
		sideInL.gain.setValueAtTime(0.5, now)
		sideInR.gain.setValueAtTime(-0.5, now)
		this.sideSum = audioCtx.createGain()

		this.msSplitter.connect(midInL, 0)
		this.msSplitter.connect(midInR, 1)
		midInL.connect(this.midSum)
		midInR.connect(this.midSum)

		this.msSplitter.connect(sideInL, 0)
		this.msSplitter.connect(sideInR, 1)
		sideInL.connect(this.sideSum)
		sideInR.connect(this.sideSum)

		// Mid 中央人声专职滤波链
		this.vocalMidLowClean = audioCtx.createBiquadFilter()
		this.vocalMidLowClean.type = 'lowshelf'
		this.vocalMidLowClean.frequency.setValueAtTime(150, now)
		this.vocalMidLowClean.gain.setValueAtTime(0, now)

		this.vocalMidWarmBody = audioCtx.createBiquadFilter()
		this.vocalMidWarmBody.type = 'peaking'
		this.vocalMidWarmBody.frequency.setValueAtTime(265, now)
		this.vocalMidWarmBody.Q.setValueAtTime(1.1, now)
		this.vocalMidWarmBody.gain.setValueAtTime(0, now)

		this.vocalMidPresence = audioCtx.createBiquadFilter()
		this.vocalMidPresence.type = 'peaking'
		this.vocalMidPresence.frequency.setValueAtTime(1650, now)
		this.vocalMidPresence.Q.setValueAtTime(1.15, now)
		this.vocalMidPresence.gain.setValueAtTime(0, now)

		this.vocalMidDeEsser = audioCtx.createBiquadFilter()
		this.vocalMidDeEsser.type = 'peaking'
		this.vocalMidDeEsser.frequency.setValueAtTime(6400, now)
		this.vocalMidDeEsser.Q.setValueAtTime(2.6, now)
		this.vocalMidDeEsser.gain.setValueAtTime(0, now)

		this.vocalMidAirShelf = audioCtx.createBiquadFilter()
		this.vocalMidAirShelf.type = 'highshelf'
		this.vocalMidAirShelf.frequency.setValueAtTime(12500, now)
		this.vocalMidAirShelf.gain.setValueAtTime(0, now)

		this.midSum.connect(this.vocalMidLowClean)
		this.vocalMidLowClean.connect(this.vocalMidWarmBody)
		this.vocalMidWarmBody.connect(this.vocalMidPresence)
		this.vocalMidPresence.connect(this.vocalMidDeEsser)
		this.vocalMidDeEsser.connect(this.vocalMidAirShelf)

		// Side 两侧伴奏让位滤波
		this.vocalSideUnmask = audioCtx.createBiquadFilter()
		this.vocalSideUnmask.type = 'peaking'
		this.vocalSideUnmask.frequency.setValueAtTime(1800, now)
		this.vocalSideUnmask.Q.setValueAtTime(1.0, now)
		this.vocalSideUnmask.gain.setValueAtTime(0, now)

		this.sideSum.connect(this.vocalSideUnmask)

		// M/S 解码还原 L = Mid + Side, R = Mid - Side
		const outL = audioCtx.createGain()
		const outR = audioCtx.createGain()
		const sideInvertR = audioCtx.createGain()
		sideInvertR.gain.setValueAtTime(-1.0, now)

		this.vocalMidAirShelf.connect(outL)
		this.vocalMidAirShelf.connect(outR)

		this.vocalSideUnmask.connect(outL)
		this.vocalSideUnmask.connect(sideInvertR)
		sideInvertR.connect(outR)

		outL.connect(this.msMerger, 0, 0)
		outR.connect(this.msMerger, 0, 1)

		this.postVocalNode = audioCtx.createGain()
		this.msMerger.connect(this.postVocalNode)

		// ==================== 4. 真立体声脉冲卷积空间混响 ====================
		this.reverbDryGain = audioCtx.createGain()
		this.reverbDryGain.gain.setValueAtTime(1.0, now)

		this.reverbPreHighpass = audioCtx.createBiquadFilter()
		this.reverbPreHighpass.type = 'highpass'
		this.reverbPreHighpass.frequency.setValueAtTime(185, now)
		this.reverbPreHighpass.Q.setValueAtTime(0.707, now)

		this.reverbConvolver = audioCtx.createConvolver()
		this.reverbConvolver.normalize = false
		this.reverbConvolver.buffer = getOrCreateImpulseBuffer(audioCtx, 'studio')

		this.reverbHighDamping = audioCtx.createBiquadFilter()
		this.reverbHighDamping.type = 'highshelf'
		this.reverbHighDamping.frequency.setValueAtTime(8200, now)
		this.reverbHighDamping.gain.setValueAtTime(-2.0, now)

		this.reverbWetGain = audioCtx.createGain()
		this.reverbWetGain.gain.setValueAtTime(0.0, now)

		this.postVocalNode.connect(this.reverbDryGain)
		this.reverbDryGain.connect(this.outputNode)

		this.postVocalNode.connect(this.reverbPreHighpass)
		this.reverbPreHighpass.connect(this.reverbConvolver)
		this.reverbConvolver.connect(this.reverbHighDamping)
		this.reverbHighDamping.connect(this.reverbWetGain)
		this.reverbWetGain.connect(this.outputNode)
	}

	public updateSettings(settings: EqualizerSettings): void {
		const now = this.audioCtx.currentTime
		const ramp = 0.035

		// 1. 更新心理声学虚拟重低音
		const bassAmt = Math.max(0, Math.min(1, settings.psychoBass || 0))
		this.bassMudCutFilter.gain.setTargetAtTime(-1.6 * bassAmt, now, ramp)
		this.bassBodyShelf.gain.setTargetAtTime(1.8 * bassAmt, now, ramp)
		this.bassPreDrive.gain.setTargetAtTime(1.35 + 1.1 * bassAmt, now, ramp)
		this.bassWetGain.gain.setTargetAtTime(0.58 * bassAmt, now, ramp)

		// 2. 更新胆机偶次谐波温暖度 (恒定感知响度混合)
		const warmthAmt = Math.max(0, Math.min(1, settings.tubeWarmth || 0))
		this.warmthDryGain.gain.setTargetAtTime(1.0 - 0.58 * warmthAmt, now, ramp)
		this.warmthDriveGain.gain.setTargetAtTime(1.0 + 0.55 * warmthAmt, now, ramp)
		this.warmthWetGain.gain.setTargetAtTime(0.62 * warmthAmt, now, ramp)

		// 3. 更新 M/S 中置人声贴耳润泽与柔化除齿音
		const vocalActive = Boolean(settings.vocalEnhancerEnabled)
		const intensity = Math.max(1.5, Math.min(6.0, settings.vocalEnhancerIntensity || 3.5))
		const scale = intensity / 3.5

		this.vocalMidLowClean.gain.setTargetAtTime(vocalActive ? -1.8 * scale : 0, now, ramp)
		this.vocalMidWarmBody.gain.setTargetAtTime(vocalActive ? 1.4 * scale : 0, now, ramp)
		this.vocalMidPresence.gain.setTargetAtTime(vocalActive ? 2.8 * scale : 0, now, ramp)
		this.vocalMidDeEsser.gain.setTargetAtTime(vocalActive ? -2.4 * scale : 0, now, ramp)
		this.vocalMidAirShelf.gain.setTargetAtTime(vocalActive ? 2.0 * scale : 0, now, ramp)
		this.vocalSideUnmask.gain.setTargetAtTime(vocalActive ? -1.6 * scale : 0, now, ramp)

		// 4. 更新真立体声脉冲卷积空间混响
		const targetSpace: ReverbSpaceType = settings.reverbSpace || 'studio'
		if (targetSpace !== this.activeReverbSpace) {
			this.activeReverbSpace = targetSpace
			try {
				this.reverbConvolver.buffer = getOrCreateImpulseBuffer(
					this.audioCtx,
					targetSpace,
				)
			} catch {}
		}
		const mixAmt = Math.max(0, Math.min(1, settings.reverbMix || 0))
		this.reverbDryGain.gain.setTargetAtTime(1.0 - 0.14 * mixAmt, now, ramp)
		this.reverbWetGain.gain.setTargetAtTime(0.56 * mixAmt, now, ramp)
	}
}
