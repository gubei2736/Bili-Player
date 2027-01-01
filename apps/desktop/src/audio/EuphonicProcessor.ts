import type { EqualizerSettings, ReverbSpaceType } from './equalizerSettings'
import { getOrCreateImpulseBuffer } from './ImpulseResponseGenerator'

/**
 * WaveShaperNode 硬件输入域被限制在 [-1, +1]（越界即硬削波为方波）。
 * 因此我们采用 4x 宽动态净空缩放（输入先乘 0.25 衰减 -12dB，曲线内部按 [-4, +4] 真实振幅计算），
 * 使得哪怕前级 EQ 推高 +12dB（峰值达 4.0）也永远不会撞到 WaveShaper 查表边界产生破音！
 */
export const WAVESHAPER_HEADROOM_RANGE = 4.0
export const WAVESHAPER_PRE_SCALE = 1.0 / WAVESHAPER_HEADROOM_RANGE // 0.25 (-12dB)

export const SAFETY_LIMITER_HEADROOM_RANGE = 4.0
export const SAFETY_LIMITER_PRE_SCALE = 1.0 / SAFETY_LIMITER_HEADROOM_RANGE
export const SAFETY_LIMITER_KNEE = 0.90
export const SAFETY_LIMITER_CEILING = 0.985

/**
 * 构造临界透明安全峰值护栏曲线 (宽动态输入域 [-4, +4])：
 * - |x| <= 0.90：严格线性恒等 y = x，对正常音乐电平零染色、零压缩、零响度损失；
 * - |x| > 0.90：C1 连续双曲正切光滑弯曲至渐近上限 0.985 (-0.13 dBFS)，
 *   既允许等响度氛围场景饱满输出，又彻底杜绝瞬间峰值超 0dBFS 触发数字削波破音。
 */
export function createSafetyLimiterCurve(samples = 16385): Float32Array {
	const curve = new Float32Array(samples)
	const knee = SAFETY_LIMITER_KNEE
	const headroom = SAFETY_LIMITER_CEILING - knee // 0.085

	for (let i = 0; i < samples; i++) {
		const u = (i * 2) / (samples - 1) - 1
		const x = u * SAFETY_LIMITER_HEADROOM_RANGE
		const absX = Math.abs(x)
		if (absX <= knee) {
			curve[i] = x
		} else {
			const limited = knee + headroom * Math.tanh((absX - knee) / headroom)
			curve[i] = Math.sign(x) * Math.min(SAFETY_LIMITER_CEILING, limited)
		}
	}
	return curve
}

/**
 * 构造宽动态域 ([-4, +4]) 甲类电子管微非对称偶次谐波温暖传输曲线。
 * - 在正常音乐电平 (|x| <= 1.0) 内保持温和低失真 (~1.5% 甜润偶次泛音)，斜率精确校准为 1.0；
 * - 在极端大电平 (1.0 < |x| <= 4.0) 渐进平滑软弯曲，绝不产生硬截断破音；
 * - 中心点 x=0 精确校准为 0，零静态直流偏移。
 */
export function createTubeWarmthCurve(
	drive = 0.75,
	asymmetry = 0.14,
	samples = 16385,
): Float32Array {
	const curve = new Float32Array(samples)
	const dcBias = Math.tanh(drive * asymmetry)
	// 在 x=0 处的导数 d/dx [tanh(drive*(x + asym))] = drive * sech^2(drive*asym)
	// 表输出同步除以 WAVESHAPER_HEADROOM_RANGE (4.0)，与前置 0.25x 输入缩放及后置 4.0x 湿声恢复构成严格的 1:1 单位增益闭环！
	const sechSq = 1 - dcBias * dcBias
	const denom = Math.max(0.1, drive * sechSq) * WAVESHAPER_HEADROOM_RANGE

	for (let i = 0; i < samples; i++) {
		const u = (i * 2) / (samples - 1) - 1 // WaveShaper 归一化索引 [-1, +1]
		const x = u * WAVESHAPER_HEADROOM_RANGE // 真实信号振幅 [-4.0, +4.0]
		const raw = (Math.tanh(drive * (x + asymmetry)) - dcBias) / denom
		curve[i] = Math.max(-0.98, Math.min(0.98, raw))
	}
	return curve
}

/**
 * 构造宽动态域 ([-4, +4]) 心理声学虚拟重低音倍频泛音激励曲线。
 * tanh^2(x) 对正弦基频 f0 纯净生成 2f0 二倍频余弦（直流项由后级 28Hz 高通彻底滤除），辅以温和 3f0 三次谐波。
 */
export function createPsychoBassHarmonicCurve(samples = 16385): Float32Array {
	const curve = new Float32Array(samples)
	for (let i = 0; i < samples; i++) {
		const u = (i * 2) / (samples - 1) - 1
		const x = u * WAVESHAPER_HEADROOM_RANGE // [-4.0, +4.0]
		const t1 = Math.tanh(1.1 * x)
		const secondHarmonic = 0.36 * (t1 * t1)
		const thirdHarmonic = 0.24 * (Math.tanh(1.45 * x) - x * Math.exp(-0.4 * x * x))
		curve[i] = Math.max(-0.95, Math.min(0.95, secondHarmonic + thirdHarmonic))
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
		lowShelfDb: Number((5.0 * shaped).toFixed(3)),
		highShelfDb: Number((2.8 * shaped).toFixed(3)),
	}
}

/**
 * 心理声学听感塑形处理器 (Euphonic DSP Processor - 严格全链路峰值守恒防破音架构)
 */
export class EuphonicProcessor {
	private audioCtx: AudioContext
	public inputNode: GainNode
	public outputNode: GainNode

	// 1. 心理声学虚拟重低音节点
	private bassDryTrim: GainNode
	private bassMudCutFilter: BiquadFilterNode // 210Hz 微凹脱掉低频浑浊感
	private bassBandpass: BiquadFilterNode // 提取 45~105Hz 基频
	private bassPreScaleGain: GainNode // 缩放至 [-1, 1] 安全查表域
	private bassShaper: WaveShaperNode
	private bassDcBlocker: BiquadFilterNode
	private bassHarmonicLowpass: BiquadFilterNode
	private bassWetGain: GainNode
	private postBassNode: GainNode

	// 2. 胆机偶次谐波温暖染色节点 (4x 宽动态域防边界截断)
	private warmthDryGain: GainNode
	private warmthRollOff: BiquadFilterNode
	private warmthPreScaleGain: GainNode
	private warmthShaper: WaveShaperNode
	private warmthDcBlocker: BiquadFilterNode
	private warmthWetGain: GainNode
	private postWarmthNode: GainNode

	// 3. M/S 中置人声贴耳润泽 + 齿音柔化网络
	private msSplitter: ChannelSplitterNode
	private msMerger: ChannelMergerNode
	private midSum: GainNode
	private sideSum: GainNode

	private vocalMidTrim: GainNode // 自动净空配平，提升中置亲切感的同时防止峰值超标
	private vocalMidLowClean: BiquadFilterNode
	private vocalMidWarmBody: BiquadFilterNode
	private vocalMidPresence: BiquadFilterNode
	private vocalMidDeEsser: BiquadFilterNode
	private vocalMidAirShelf: BiquadFilterNode
	private vocalSideUnmask: BiquadFilterNode
	private postVocalNode: GainNode

	// 4. 真立体声脉冲卷积空间混响总线 (L2 单位能量校准)
	private reverbDryGain: GainNode
	private reverbPreHighpass: BiquadFilterNode
	private reverbConvolver: ConvolverNode
	private reverbWetGain: GainNode
	private activeReverbSpace: ReverbSpaceType = 'studio'

	// 按需动态断连状态：关闭/0% 时物理断开重型 WaveShaper / Convolver 输入，彻底释放实时音频线程 CPU
	private bassBranchConnected = false
	private warmthBranchConnected = false
	private reverbBranchConnected = false
	private bassDisconnectTimer: ReturnType<typeof setTimeout> | null = null
	private warmthDisconnectTimer: ReturnType<typeof setTimeout> | null = null
	private reverbDisconnectTimer: ReturnType<typeof setTimeout> | null = null

	constructor(audioCtx: AudioContext) {
		this.audioCtx = audioCtx
		const now = audioCtx.currentTime

		this.inputNode = audioCtx.createGain()
		this.outputNode = audioCtx.createGain()

		// ==================== 1. 心理声学虚拟重低音 ====================
		this.bassDryTrim = audioCtx.createGain()
		this.bassDryTrim.gain.setValueAtTime(1.0, now)

		this.bassMudCutFilter = audioCtx.createBiquadFilter()
		this.bassMudCutFilter.type = 'peaking'
		this.bassMudCutFilter.frequency.setValueAtTime(210, now)
		this.bassMudCutFilter.Q.setValueAtTime(1.35, now)
		this.bassMudCutFilter.gain.setValueAtTime(0, now)

		this.postBassNode = audioCtx.createGain()

		// 主干直连
		this.inputNode.connect(this.bassDryTrim)
		this.bassDryTrim.connect(this.bassMudCutFilter)
		this.bassMudCutFilter.connect(this.postBassNode)

		// 并行倍频泛音激励支路 (宽动态输入缩放防 WaveShaper 硬边界截断)
		this.bassBandpass = audioCtx.createBiquadFilter()
		this.bassBandpass.type = 'bandpass'
		this.bassBandpass.frequency.setValueAtTime(68, now)
		this.bassBandpass.Q.setValueAtTime(1.1, now)

		this.bassPreScaleGain = audioCtx.createGain()
		this.bassPreScaleGain.gain.setValueAtTime(WAVESHAPER_PRE_SCALE, now)

		this.bassShaper = audioCtx.createWaveShaper()
		this.bassShaper.curve = createPsychoBassHarmonicCurve()
		this.bassShaper.oversample = '2x'

		this.bassDcBlocker = audioCtx.createBiquadFilter()
		this.bassDcBlocker.type = 'highpass'
		this.bassDcBlocker.frequency.setValueAtTime(28, now)
		this.bassDcBlocker.Q.setValueAtTime(0.707, now)

		this.bassHarmonicLowpass = audioCtx.createBiquadFilter()
		this.bassHarmonicLowpass.type = 'lowpass'
		this.bassHarmonicLowpass.frequency.setValueAtTime(175, now)
		this.bassHarmonicLowpass.Q.setValueAtTime(0.707, now)

		this.bassWetGain = audioCtx.createGain()
		this.bassWetGain.gain.setValueAtTime(0, now)

		// 虚拟重低音支路内部预连，但入口 (inputNode -> bassBandpass) 按需动态接通
		this.bassBandpass.connect(this.bassPreScaleGain)
		this.bassPreScaleGain.connect(this.bassShaper)
		this.bassShaper.connect(this.bassDcBlocker)
		this.bassDcBlocker.connect(this.bassHarmonicLowpass)
		this.bassHarmonicLowpass.connect(this.bassWetGain)
		this.bassWetGain.connect(this.postBassNode)

		// ==================== 2. 胆机偶次谐波温暖染色 ====================
		this.warmthDryGain = audioCtx.createGain()
		this.warmthDryGain.gain.setValueAtTime(1.0, now)

		this.warmthRollOff = audioCtx.createBiquadFilter()
		this.warmthRollOff.type = 'lowpass'
		this.warmthRollOff.frequency.setValueAtTime(15500, now)
		this.warmthRollOff.Q.setValueAtTime(0.65, now)

		this.warmthPreScaleGain = audioCtx.createGain()
		this.warmthPreScaleGain.gain.setValueAtTime(WAVESHAPER_PRE_SCALE, now)

		this.warmthShaper = audioCtx.createWaveShaper()
		this.warmthShaper.curve = createTubeWarmthCurve(0.75, 0.14)
		this.warmthShaper.oversample = '2x'

		this.warmthDcBlocker = audioCtx.createBiquadFilter()
		this.warmthDcBlocker.type = 'highpass'
		this.warmthDcBlocker.frequency.setValueAtTime(18, now)
		this.warmthDcBlocker.Q.setValueAtTime(0.707, now)

		this.warmthWetGain = audioCtx.createGain()
		this.warmthWetGain.gain.setValueAtTime(0.0, now)

		this.postWarmthNode = audioCtx.createGain()

		this.postBassNode.connect(this.warmthDryGain)
		this.warmthDryGain.connect(this.postWarmthNode)

		// 胆机支路内部预连，但入口 (postBassNode -> warmthRollOff) 按需动态接通
		this.warmthRollOff.connect(this.warmthPreScaleGain)
		this.warmthPreScaleGain.connect(this.warmthShaper)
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

		// Mid 中央人声专职滤波链 + 自动防削波净空配平
		this.vocalMidTrim = audioCtx.createGain()
		this.vocalMidTrim.gain.setValueAtTime(1.0, now)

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

		this.midSum.connect(this.vocalMidTrim)
		this.vocalMidTrim.connect(this.vocalMidLowClean)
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
		this.reverbPreHighpass.frequency.setValueAtTime(175, now)
		this.reverbPreHighpass.Q.setValueAtTime(0.707, now)

		this.reverbConvolver = audioCtx.createConvolver()
		this.reverbConvolver.normalize = false
		this.reverbConvolver.buffer = getOrCreateImpulseBuffer(audioCtx, 'studio')

		this.reverbWetGain = audioCtx.createGain()
		this.reverbWetGain.gain.setValueAtTime(0.0, now)

		this.postVocalNode.connect(this.reverbDryGain)
		this.reverbDryGain.connect(this.outputNode)

		// 混响卷积支路内部预连，但入口 (postVocalNode -> reverbPreHighpass) 按需动态接通
		// 移除统一高频衰减盖板，使 4 大空间脉冲各自的频谱明暗差异完整展现
		this.reverbPreHighpass.connect(this.reverbConvolver)
		this.reverbConvolver.connect(this.reverbWetGain)
		this.reverbWetGain.connect(this.outputNode)
	}

	private setBranchConnected(
		kind: 'bass' | 'warmth' | 'reverb',
		shouldConnect: boolean,
	): void {
		if (kind === 'bass') {
			if (this.bassDisconnectTimer) {
				clearTimeout(this.bassDisconnectTimer)
				this.bassDisconnectTimer = null
			}
			if (shouldConnect) {
				if (!this.bassBranchConnected) {
					try {
						this.inputNode.connect(this.bassBandpass)
						this.bassBranchConnected = true
					} catch {}
				}
			} else if (this.bassBranchConnected) {
				this.bassDisconnectTimer = setTimeout(() => {
					this.bassDisconnectTimer = null
					if (this.bassBranchConnected) {
						try {
							this.inputNode.disconnect(this.bassBandpass)
						} catch {}
						this.bassBranchConnected = false
					}
				}, 180)
			}
			return
		}

		if (kind === 'warmth') {
			if (this.warmthDisconnectTimer) {
				clearTimeout(this.warmthDisconnectTimer)
				this.warmthDisconnectTimer = null
			}
			if (shouldConnect) {
				if (!this.warmthBranchConnected) {
					try {
						this.postBassNode.connect(this.warmthRollOff)
						this.warmthBranchConnected = true
					} catch {}
				}
			} else if (this.warmthBranchConnected) {
				this.warmthDisconnectTimer = setTimeout(() => {
					this.warmthDisconnectTimer = null
					if (this.warmthBranchConnected) {
						try {
							this.postBassNode.disconnect(this.warmthRollOff)
						} catch {}
						this.warmthBranchConnected = false
					}
				}, 180)
			}
			return
		}

		if (this.reverbDisconnectTimer) {
			clearTimeout(this.reverbDisconnectTimer)
			this.reverbDisconnectTimer = null
		}
		if (shouldConnect) {
			if (!this.reverbBranchConnected) {
				try {
					this.postVocalNode.connect(this.reverbPreHighpass)
					this.reverbBranchConnected = true
				} catch {}
			}
		} else if (this.reverbBranchConnected) {
			this.reverbDisconnectTimer = setTimeout(() => {
				this.reverbDisconnectTimer = null
				if (this.reverbBranchConnected) {
					try {
						this.postVocalNode.disconnect(this.reverbPreHighpass)
					} catch {}
					this.reverbBranchConnected = false
				}
			}, 220)
		}
	}

	public updateSettings(settings: EqualizerSettings): void {
		const now = this.audioCtx.currentTime
		const ramp = 0.035

		// 1. 更新心理声学虚拟重低音 (不再砍干声响度，仅用 210Hz 微凹消除低频浑浊)
		const bassAmt = Math.max(0, Math.min(1, settings.psychoBass || 0))
		this.setBranchConnected('bass', bassAmt > 0.005)
		this.bassDryTrim.gain.setTargetAtTime(1.0, now, ramp)
		this.bassMudCutFilter.gain.setTargetAtTime(-1.8 * bassAmt, now, ramp)
		this.bassPreScaleGain.gain.setTargetAtTime(
			WAVESHAPER_PRE_SCALE * (1.0 + 0.45 * bassAmt),
			now,
			ramp,
		)
		this.bassWetGain.gain.setTargetAtTime(
			bassAmt > 0.005 ? 0.52 * bassAmt : 0,
			now,
			ramp,
		)

		// 2. 更新胆机偶次谐波温暖度 (4x 宽动态域单位增益闭环，无损恒响度)
		const warmthAmt = Math.max(0, Math.min(1, settings.tubeWarmth || 0))
		this.setBranchConnected('warmth', warmthAmt > 0.005)
		const driveBoost = 1.0 + 0.35 * warmthAmt
		this.warmthPreScaleGain.gain.setTargetAtTime(
			WAVESHAPER_PRE_SCALE * driveBoost,
			now,
			ramp,
		)
		this.warmthDryGain.gain.setTargetAtTime(
			warmthAmt > 0.005 ? 1.0 - 0.65 * warmthAmt : 1.0,
			now,
			ramp,
		)
		this.warmthWetGain.gain.setTargetAtTime(
			warmthAmt > 0.005
				? (0.65 * warmthAmt * WAVESHAPER_HEADROOM_RANGE) / driveBoost
				: 0,
			now,
			ramp,
		)

		// 3. 更新 M/S 中置人声贴耳润泽与柔化除齿音 (极轻中置微配平，避免开启人声润泽后声音变小)
		const vocalActive = Boolean(settings.vocalEnhancerEnabled)
		const intensity = Math.max(1.5, Math.min(6.0, settings.vocalEnhancerIntensity || 3.5))
		const scale = intensity / 3.5

		const midTrimLinear = vocalActive ? Math.pow(10, (-0.4 * scale) / 20) : 1.0
		this.vocalMidTrim.gain.setTargetAtTime(midTrimLinear, now, ramp)
		this.vocalMidLowClean.gain.setTargetAtTime(vocalActive ? -1.8 * scale : 0, now, ramp)
		this.vocalMidWarmBody.gain.setTargetAtTime(vocalActive ? 1.3 * scale : 0, now, ramp)
		this.vocalMidPresence.gain.setTargetAtTime(vocalActive ? 2.6 * scale : 0, now, ramp)
		this.vocalMidDeEsser.gain.setTargetAtTime(vocalActive ? -2.4 * scale : 0, now, ramp)
		this.vocalMidAirShelf.gain.setTargetAtTime(vocalActive ? 2.0 * scale : 0, now, ramp)
		this.vocalSideUnmask.gain.setTargetAtTime(vocalActive ? -1.8 * scale : 0, now, ramp)

		// 4. 更新真立体声脉冲卷积空间混响
		// 空间模型联动前置高通 + 保持直达声满响度 + 对数感知湿声曲线，使 4 大空间听感清晰分明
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
		const preHpMap: Record<ReverbSpaceType, number> = {
			livehouse: 110,
			lounge: 140,
			hall: 150,
			studio: 175,
		}
		this.reverbPreHighpass.frequency.setTargetAtTime(
			preHpMap[targetSpace] ?? 160,
			now,
			ramp,
		)

		const mixAmt = Math.max(0, Math.min(1, settings.reverbMix || 0))
		const reverbActive = mixAmt > 0.005
		this.setBranchConnected('reverb', reverbActive)

		// 常规空间包裹度 (<= 45%) 保持 1.0 满幅直达声，绝不压小音量；大湿声占比才温和平衡干湿
		const dryGainTarget =
			mixAmt <= 0.45 ? 1.0 : 1.0 - 0.16 * ((mixAmt - 0.45) / 0.55)
		const wetGainTarget = reverbActive ? 0.85 * Math.pow(mixAmt, 0.72) : 0
		this.reverbDryGain.gain.setTargetAtTime(dryGainTarget, now, ramp)
		this.reverbWetGain.gain.setTargetAtTime(wetGainTarget, now, ramp)
	}

	public dispose(): void {
		if (this.bassDisconnectTimer) clearTimeout(this.bassDisconnectTimer)
		if (this.warmthDisconnectTimer) clearTimeout(this.warmthDisconnectTimer)
		if (this.reverbDisconnectTimer) clearTimeout(this.reverbDisconnectTimer)
		try {
			this.inputNode.disconnect()
			this.outputNode.disconnect()
		} catch {}
	}
}
