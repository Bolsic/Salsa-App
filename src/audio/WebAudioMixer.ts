import type {
  AnnouncementOutput,
  Figure,
  PracticeConfig,
  PracticeSnapshot,
  RhythmPattern,
  RhythmOutput,
} from '../core'
import { figureSpeechText, type SpeechAudioClip } from '../speech/types'

const THREE_TWO_CLAVE = new Set([0, 3, 6, 10, 12])
const TWO_THREE_CLAVE = new Set([2, 4, 8, 11, 14])
const CONGA_SLAPS = new Set([2, 10])
const CONGA_OPEN_TONES = new Set([7, 15])

export type RhythmVoice = 'clave' | 'conga-slap' | 'conga-open' | 'metronome-tick' | 'metronome-accent'

/** Pure rhythm plan used by the real-time mixer and timing tests. */
export function rhythmVoicesAtHalfBeat(pattern: RhythmPattern, musicalHalfBeat: number): RhythmVoice[] {
  const position = ((musicalHalfBeat % 16) + 16) % 16
  if (pattern === 'metronome') {
    if (position % 2 !== 0) return []
    return position === 0 || position === 8 ? ['metronome-accent'] : ['metronome-tick']
  }

  const voices: RhythmVoice[] = []
  const claveHits = pattern === 'salsa-three-two' ? THREE_TWO_CLAVE : TWO_THREE_CLAVE
  if (claveHits.has(position)) voices.push('clave')
  if (CONGA_SLAPS.has(position)) voices.push('conga-slap')
  if (CONGA_OPEN_TONES.has(position)) voices.push('conga-open')
  return voices
}

interface SampleBank {
  clave: AudioBuffer
  congaOpen: AudioBuffer
  congaSlap: AudioBuffer
  metronomeTick: AudioBuffer
  metronomeAccent: AudioBuffer
  countIn: AudioBuffer
  cue: AudioBuffer
}

interface PreparedAnnouncement {
  signature: string
  buffer: AudioBuffer
}

const SPEECH_GAIN = 1
const RHYTHM_DUCK_GAIN = 0.3
const DUCK_ATTACK_SECONDS = 0.025
const DUCK_RELEASE_SECONDS = 0.09
const SPEECH_SILENCE_THRESHOLD = 0.003
const SPEECH_SILENCE_PADDING_SECONDS = 0.04

export class WebAudioMixer implements RhythmOutput, AnnouncementOutput {
  private context: AudioContext | null = null
  private samples: SampleBank | null = null
  private loading: Promise<void> | null = null
  private sessionGain: GainNode | null = null
  private rhythmGain: GainNode | null = null
  private announcementGain: GainNode | null = null
  private sources = new Set<AudioBufferSourceNode>()
  private announcements = new Map<string, PreparedAnnouncement>()
  private sessionActive = false
  private intentionallyChangingState = false

  constructor(private readonly onUnexpectedSuspension: () => void) {}

  get currentTime(): number {
    return this.requireContext().currentTime
  }

  async prepare(): Promise<void> {
    const context = this.ensureContext()
    this.intentionallyChangingState = true
    try {
      if (context.state !== 'running') await context.resume()
      if (context.state !== 'running') throw new Error('Audio is waiting for a user gesture.')
    } finally {
      this.intentionallyChangingState = false
    }
    this.loading ??= this.loadSamples(context)
    await this.loading
  }

  beginSession(): void {
    this.sessionActive = true
    this.ensureSessionGraph()
  }

  scheduleRhythm(
    atSeconds: number,
    snapshot: PracticeSnapshot,
    musicalHalfBeat: number,
    config: PracticeConfig,
  ): void {
    const samples = this.requireSamples()
    if (snapshot.phase === 'count-in') {
      if (musicalHalfBeat % 2 === 0) this.scheduleRhythmBuffer(samples.countIn, atSeconds, 0.74)
      return
    }
    if (snapshot.phase === 'paused' || snapshot.phase === 'completed' || snapshot.phase === 'idle') return

    for (const voice of rhythmVoicesAtHalfBeat(config.rhythmPattern, musicalHalfBeat)) {
      if (voice === 'clave') this.scheduleRhythmBuffer(samples.clave, atSeconds, 0.82)
      else if (voice === 'conga-slap') this.scheduleRhythmBuffer(samples.congaSlap, atSeconds, 0.63)
      else if (voice === 'conga-open') this.scheduleRhythmBuffer(samples.congaOpen, atSeconds, 0.72)
      else if (voice === 'metronome-accent') this.scheduleRhythmBuffer(samples.metronomeAccent, atSeconds, 0.92)
      else this.scheduleRhythmBuffer(samples.metronomeTick, atSeconds, 0.54)
    }
  }

  scheduleCue(atSeconds: number): void {
    this.scheduleAnnouncementBuffer(this.requireSamples().cue, atSeconds, 0.9)
  }

  hasPreparedAnnouncement(figure: Figure, maxDurationSeconds = Number.POSITIVE_INFINITY): boolean {
    const announcement = this.announcements.get(figure.id)
    return announcement?.signature === announcementSignature(figure)
      && announcement.buffer.duration <= maxDurationSeconds
  }

  async prepareAnnouncement(
    figure: Figure,
    clip: SpeechAudioClip,
    maxDurationSeconds = Number.POSITIVE_INFINITY,
  ): Promise<boolean> {
    if (this.hasPreparedAnnouncement(figure, maxDurationSeconds)) return true
    try {
      const context = this.requireContext()
      const decoded = await context.decodeAudioData(clip.bytes.slice(0))
      const buffer = decoded.duration > maxDurationSeconds
        ? trimDecodedSilence(context, decoded)
        : decoded
      if (!buffer) {
        this.announcements.delete(figure.id)
        return false
      }
      if (buffer.duration > maxDurationSeconds) {
        this.announcements.delete(figure.id)
        return false
      }
      this.announcements.set(figure.id, { signature: announcementSignature(figure), buffer })
      return true
    } catch {
      this.announcements.delete(figure.id)
      return false
    }
  }

  scheduleAnnouncement(atSeconds: number, figure: Figure): 'speech' | 'fallback' {
    const announcement = this.announcements.get(figure.id)
    if (!announcement || announcement.signature !== announcementSignature(figure)) {
      this.scheduleCue(atSeconds)
      return 'fallback'
    }

    const rhythmGain = this.requireRhythmGain()
    this.scheduleAnnouncementBuffer(
      announcement.buffer,
      atSeconds,
      SPEECH_GAIN,
      () => this.restoreRhythmGain(rhythmGain),
    )
    this.scheduleRhythmDuck(atSeconds, announcement.buffer.duration)
    return 'speech'
  }

  cancel(): void {
    this.sessionActive = false
    const now = this.context?.currentTime ?? 0
    if (this.sessionGain) {
      this.sessionGain.gain.cancelScheduledValues(now)
      this.sessionGain.gain.setValueAtTime(0, now)
    }
    if (this.rhythmGain) {
      this.rhythmGain.gain.cancelScheduledValues(now)
      this.rhythmGain.gain.setValueAtTime(0, now)
    }
    if (this.announcementGain) {
      this.announcementGain.gain.cancelScheduledValues(now)
      this.announcementGain.gain.setValueAtTime(0, now)
    }
    for (const source of this.sources) {
      try {
        source.stop()
      } catch {
        // A source that has already ended needs no further cleanup.
      }
    }
    this.sources.clear()
    this.rhythmGain?.disconnect()
    this.announcementGain?.disconnect()
    this.sessionGain?.disconnect()
    this.sessionGain = null
    this.rhythmGain = null
    this.announcementGain = null
  }

  async close(): Promise<void> {
    this.cancel()
    if (this.context && this.context.state !== 'closed') {
      this.intentionallyChangingState = true
      try {
        await this.context.close()
      } finally {
        this.intentionallyChangingState = false
      }
    }
  }

  private ensureContext(): AudioContext {
    if (!this.context) {
      this.context = new AudioContext({ latencyHint: 'interactive' })
      this.context.addEventListener('statechange', () => {
        if (
          this.sessionActive
          && !this.intentionallyChangingState
          && this.context?.state !== 'running'
          && this.context?.state !== 'closed'
        ) {
          this.onUnexpectedSuspension()
        }
      })
    }
    return this.context
  }

  private ensureSessionGraph(): void {
    if (!this.sessionGain) {
      const context = this.requireContext()
      this.sessionGain = context.createGain()
      this.sessionGain.gain.value = 1
      this.rhythmGain = context.createGain()
      this.rhythmGain.gain.value = 1
      this.announcementGain = context.createGain()
      this.announcementGain.gain.value = 1
      this.rhythmGain.connect(this.sessionGain)
      this.announcementGain.connect(this.sessionGain)
      this.sessionGain.connect(context.destination)
    }
  }

  private scheduleRhythmBuffer(buffer: AudioBuffer, atSeconds: number, gain: number): void {
    this.ensureSessionGraph()
    this.scheduleBuffer(buffer, atSeconds, gain, this.requireRhythmGain())
  }

  private scheduleAnnouncementBuffer(
    buffer: AudioBuffer,
    atSeconds: number,
    gain: number,
    onEnded?: () => void,
  ): void {
    this.ensureSessionGraph()
    this.scheduleBuffer(buffer, atSeconds, gain, this.requireAnnouncementGain(), onEnded)
  }

  private scheduleBuffer(
    buffer: AudioBuffer,
    atSeconds: number,
    gain: number,
    output: AudioNode,
    onEnded?: () => void,
  ): void {
    const context = this.requireContext()
    const source = context.createBufferSource()
    const voiceGain = context.createGain()
    source.buffer = buffer
    voiceGain.gain.value = gain
    source.connect(voiceGain).connect(output)
    this.sources.add(source)
    source.addEventListener('ended', () => {
      this.sources.delete(source)
      source.disconnect()
      voiceGain.disconnect()
      onEnded?.()
    })
    source.start(Math.max(atSeconds, context.currentTime))
  }

  private scheduleRhythmDuck(atSeconds: number, duration: number): void {
    const context = this.requireContext()
    const gain = this.requireRhythmGain().gain
    const start = Math.max(atSeconds, context.currentTime)
    const end = start + Math.max(0, duration)
    gain.setValueAtTime(1, start)
    gain.linearRampToValueAtTime(RHYTHM_DUCK_GAIN, start + DUCK_ATTACK_SECONDS)
    gain.setValueAtTime(RHYTHM_DUCK_GAIN, end)
    gain.linearRampToValueAtTime(1, end + DUCK_RELEASE_SECONDS)
    gain.setValueAtTime(1, end + DUCK_RELEASE_SECONDS + 0.001)
  }

  private restoreRhythmGain(expectedRhythmGain: GainNode): void {
    if (!this.sessionActive || !this.context || this.rhythmGain !== expectedRhythmGain) return
    const now = this.context.currentTime
    const gain = expectedRhythmGain.gain
    gain.cancelScheduledValues(now)
    gain.setTargetAtTime(1, now, DUCK_RELEASE_SECONDS / 3)
    gain.setValueAtTime(1, now + DUCK_RELEASE_SECONDS)
  }

  private requireRhythmGain(): GainNode {
    if (!this.rhythmGain) throw new Error('An audio session has not started.')
    return this.rhythmGain
  }

  private requireAnnouncementGain(): GainNode {
    if (!this.announcementGain) throw new Error('An audio session has not started.')
    return this.announcementGain
  }

  private async loadSamples(context: AudioContext): Promise<void> {
    const base = import.meta.env.BASE_URL
    const [clave, congaOpen, congaSlap] = await Promise.all([
      this.decodeOrFallback(`${base}audio/clave.wav`, () => synthTone(context, 1_850, 0.045, 45)),
      this.decodeOrFallback(`${base}audio/conga_open.wav`, () => synthConga(context)),
      this.decodeOrFallback(`${base}audio/conga_slap.wav`, () => synthNoise(context)),
    ])
    this.samples = {
      clave,
      congaOpen,
      congaSlap,
      metronomeTick: synthTone(context, 980, 0.035, 95),
      metronomeAccent: synthTone(context, 1_620, 0.052, 70),
      countIn: synthTone(context, 1_150, 0.055, 40),
      cue: synthCue(context),
    }
  }

  private async decodeOrFallback(url: string, fallback: () => AudioBuffer): Promise<AudioBuffer> {
    try {
      const response = await fetch(url)
      if (!response.ok) throw new Error(`Audio request failed: ${response.status}`)
      return await this.requireContext().decodeAudioData(await response.arrayBuffer())
    } catch {
      return fallback()
    }
  }

  private requireContext(): AudioContext {
    if (!this.context) throw new Error('Audio has not been prepared.')
    return this.context
  }

  private requireSamples(): SampleBank {
    if (!this.samples) throw new Error('Audio samples have not loaded.')
    return this.samples
  }
}

function trimDecodedSilence(context: BaseAudioContext, buffer: AudioBuffer): AudioBuffer | null {
  let firstAudibleFrame = buffer.length
  let lastAudibleFrame = -1

  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const values = buffer.getChannelData(channel)
    for (let frame = 0; frame < values.length; frame += 1) {
      if (Math.abs(values[frame]) < SPEECH_SILENCE_THRESHOLD) continue
      firstAudibleFrame = Math.min(firstAudibleFrame, frame)
      lastAudibleFrame = Math.max(lastAudibleFrame, frame)
    }
  }

  if (lastAudibleFrame < 0) return null
  const paddingFrames = Math.ceil(buffer.sampleRate * SPEECH_SILENCE_PADDING_SECONDS)
  const startFrame = Math.max(0, firstAudibleFrame - paddingFrames)
  const endFrame = Math.min(buffer.length, lastAudibleFrame + paddingFrames + 1)
  if (startFrame === 0 && endFrame === buffer.length) return buffer

  const trimmed = context.createBuffer(buffer.numberOfChannels, endFrame - startFrame, buffer.sampleRate)
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    trimmed.getChannelData(channel).set(buffer.getChannelData(channel).subarray(startFrame, endFrame))
  }
  return trimmed
}

function announcementSignature(figure: Figure): string {
  return `${figure.speechLocale}\u0000${figureSpeechText(figure)}`
}

function synthTone(context: BaseAudioContext, frequency: number, seconds: number, decay: number): AudioBuffer {
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * seconds), context.sampleRate)
  const values = buffer.getChannelData(0)
  for (let index = 0; index < values.length; index += 1) {
    const time = index / context.sampleRate
    values[index] = Math.sin(2 * Math.PI * frequency * time) * Math.exp(-decay * time)
  }
  return buffer
}

function synthConga(context: BaseAudioContext): AudioBuffer {
  const seconds = 0.22
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * seconds), context.sampleRate)
  const values = buffer.getChannelData(0)
  for (let index = 0; index < values.length; index += 1) {
    const time = index / context.sampleRate
    const pitch = 185 * (1 + 0.18 * Math.exp(-30 * time))
    const body = Math.sin(2 * Math.PI * pitch * time)
    const overtone = 0.28 * Math.sin(2 * Math.PI * pitch * 2.05 * time)
    values[index] = (body + overtone) * Math.exp(-15 * time)
  }
  return buffer
}

function synthNoise(context: BaseAudioContext): AudioBuffer {
  const buffer = context.createBuffer(1, Math.ceil(context.sampleRate * 0.075), context.sampleRate)
  const values = buffer.getChannelData(0)
  let state = 0x5a15a
  let filtered = 0
  for (let index = 0; index < values.length; index += 1) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
    const noise = state / 0xffff_ffff * 2 - 1
    filtered = filtered * 0.35 + noise * 0.65
    values[index] = filtered * Math.exp(-50 * index / context.sampleRate)
  }
  return buffer
}

function synthCue(context: BaseAudioContext): AudioBuffer {
  const firstSeconds = 0.095
  const gapSeconds = 0.055
  const secondSeconds = 0.12
  const buffer = context.createBuffer(
    1,
    Math.ceil(context.sampleRate * (firstSeconds + gapSeconds + secondSeconds)),
    context.sampleRate,
  )
  const values = buffer.getChannelData(0)
  const secondStart = Math.floor(context.sampleRate * (firstSeconds + gapSeconds))
  for (let index = 0; index < values.length; index += 1) {
    if (index < context.sampleRate * firstSeconds) {
      const time = index / context.sampleRate
      values[index] = 0.72 * Math.sin(2 * Math.PI * 760 * time) * Math.exp(-18 * time)
    } else if (index >= secondStart) {
      const time = (index - secondStart) / context.sampleRate
      values[index] = 0.68 * Math.sin(2 * Math.PI * 1_080 * time) * Math.exp(-16 * time)
    }
  }
  return buffer
}
