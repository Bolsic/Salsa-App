import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WebAudioMixer } from '../../src/audio/WebAudioMixer'
import type { Figure } from '../../src/core'

const figure: Figure = {
  id: 'echo',
  name: 'Echo',
  durationEightCounts: 2,
  selected: true,
  frequency: 'normal',
  practiceMode: 'solo',
  spokenText: null,
  speechLocale: 'en-US',
}

class FakeAudioParam {
  value = 1
  calls: Array<[method: string, value?: number, at?: number]> = []
  cancelScheduledValues(at: number): void { this.calls.push(['cancel', undefined, at]) }
  setValueAtTime(value: number, at: number): void { this.calls.push(['set', value, at]) }
  linearRampToValueAtTime(value: number, at: number): void { this.calls.push(['ramp', value, at]) }
  setTargetAtTime(value: number, at: number): void { this.calls.push(['target', value, at]) }
}

class FakeNode {
  disconnected = false
  connect<T>(target: T): T { return target }
  disconnect(): void { this.disconnected = true }
}

class FakeGain extends FakeNode {
  gain = new FakeAudioParam()
}

class FakeBuffer {
  readonly duration: number
  readonly length: number
  readonly numberOfChannels = 1
  private readonly values: Float32Array

  constructor(length: number, readonly sampleRate: number) {
    this.length = length
    this.duration = length / sampleRate
    this.values = new Float32Array(length)
  }

  getChannelData(): Float32Array { return this.values }
}

class FakeSource extends FakeNode {
  buffer: FakeBuffer | null = null
  starts: number[] = []
  stopCount = 0
  private ended: (() => void) | null = null

  addEventListener(type: string, listener: () => void): void {
    if (type === 'ended') this.ended = listener
  }
  start(at: number): void { this.starts.push(at) }
  stop(): void { this.stopCount += 1 }
  finish(): void { this.ended?.() }
}

class FakeAudioContext {
  currentTime = 1
  sampleRate = 24_000
  state: AudioContextState = 'running'
  destination = new FakeNode()
  gains: FakeGain[] = []
  sources: FakeSource[] = []
  speechDecodeCount = 0
  decodedSpeechDuration = 1.2
  speechActiveRange: readonly [number, number] | null = null

  addEventListener(): void {}
  async resume(): Promise<void> { this.state = 'running' }
  async close(): Promise<void> { this.state = 'closed' }
  createGain(): FakeGain {
    const gain = new FakeGain()
    this.gains.push(gain)
    return gain
  }
  createBuffer(_channels: number, length: number, sampleRate: number): FakeBuffer {
    return new FakeBuffer(length, sampleRate)
  }
  createBufferSource(): FakeSource {
    const source = new FakeSource()
    this.sources.push(source)
    return source
  }
  async decodeAudioData(): Promise<FakeBuffer> {
    this.speechDecodeCount += 1
    const buffer = new FakeBuffer(Math.round(this.sampleRate * this.decodedSpeechDuration), this.sampleRate)
    if (this.speechActiveRange) {
      const [start, end] = this.speechActiveRange
      buffer.getChannelData().fill(0.2, Math.round(start * this.sampleRate), Math.round(end * this.sampleRate))
    }
    return buffer
  }
}

describe('WebAudioMixer spoken calls', () => {
  let context: FakeAudioContext

  beforeEach(() => {
    context = new FakeAudioContext()
    vi.stubGlobal('AudioContext', class {
      constructor() { return context }
    })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Use generated rhythm samples') }))
  })

  afterEach(() => vi.unstubAllGlobals())

  it('uses the decoded speech buffer instead of the cue and ducks only the rhythm bus', async () => {
    const mixer = new WebAudioMixer(() => undefined)
    await mixer.prepare()
    expect(await mixer.prepareAnnouncement(figure, {
      key: 'echo-key',
      bytes: new ArrayBuffer(4),
      mimeType: 'audio/mpeg',
    })).toBe(true)
    mixer.beginSession()

    expect(mixer.scheduleAnnouncement(4, figure)).toBe('speech')

    expect(context.sources).toHaveLength(1)
    expect(context.sources[0].buffer?.duration).toBeCloseTo(1.2)
    expect(context.sources[0].starts).toEqual([4])
    expect(context.gains[1].gain.calls).toEqual([
      ['set', 1, 4],
      ['ramp', 0.3, 4.025],
      ['set', 0.3, 5.2],
      ['ramp', 1, 5.29],
      ['set', 1, 5.291],
    ])
    expect(context.gains[2].gain.calls).toEqual([])
  })

  it('restores the rhythm bus when the speech source ends', async () => {
    const mixer = new WebAudioMixer(() => undefined)
    await mixer.prepare()
    await mixer.prepareAnnouncement(figure, {
      key: 'echo-key',
      bytes: new ArrayBuffer(4),
      mimeType: 'audio/mpeg',
    })
    mixer.beginSession()
    mixer.scheduleAnnouncement(4, figure)

    context.currentTime = 5.2
    context.sources[0].finish()

    expect(context.gains[1].gain.calls.slice(-3)).toEqual([
      ['cancel', undefined, 5.2],
      ['target', 1, 5.2],
      ['set', 1, 5.29],
    ])
  })

  it('falls back to the existing cue without ducking when no prompt is prepared', async () => {
    const mixer = new WebAudioMixer(() => undefined)
    await mixer.prepare()
    mixer.beginSession()

    expect(mixer.scheduleAnnouncement(3, figure)).toBe('fallback')

    expect(context.sources).toHaveLength(1)
    expect(context.sources[0].starts).toEqual([3])
    expect(context.sources[0].buffer?.duration).toBeCloseTo(0.27, 2)
    expect(context.gains[1].gain.calls).toEqual([])
  })

  it('rejects speech that would overlap the figure at the selected tempo', async () => {
    context.decodedSpeechDuration = 2.2
    const mixer = new WebAudioMixer(() => undefined)
    await mixer.prepare()

    expect(await mixer.prepareAnnouncement(figure, {
      key: 'echo-key',
      bytes: new ArrayBuffer(4),
      mimeType: 'audio/mpeg',
    }, 1.625)).toBe(false)
    expect(mixer.hasPreparedAnnouncement(figure, 1.625)).toBe(false)

    mixer.beginSession()
    expect(mixer.scheduleAnnouncement(4, figure)).toBe('fallback')
  })

  it('trims Azure silence before checking whether speech fits the lead-in', async () => {
    context.decodedSpeechDuration = 2.2
    context.speechActiveRange = [0.3, 1.1]
    const mixer = new WebAudioMixer(() => undefined)
    await mixer.prepare()

    expect(await mixer.prepareAnnouncement(figure, {
      key: 'echo-key',
      bytes: new ArrayBuffer(4),
      mimeType: 'audio/mpeg',
    }, 1.625)).toBe(true)

    mixer.beginSession()
    expect(mixer.scheduleAnnouncement(4, figure)).toBe('speech')
    expect(context.sources[0].buffer?.duration).toBeCloseTo(0.88, 2)
  })

  it('stops speech and clears gain automation while retaining decoded clips for resume', async () => {
    const mixer = new WebAudioMixer(() => undefined)
    await mixer.prepare()
    await mixer.prepareAnnouncement(figure, {
      key: 'echo-key',
      bytes: new ArrayBuffer(4),
      mimeType: 'audio/mpeg',
    })
    mixer.beginSession()
    mixer.scheduleAnnouncement(4, figure)

    mixer.cancel()

    expect(context.sources[0].stopCount).toBe(1)
    expect(context.gains[1].gain.calls).toContainEqual(['cancel', undefined, 1])
    expect(context.gains[2].gain.calls).toContainEqual(['cancel', undefined, 1])
    mixer.beginSession()
    expect(mixer.hasPreparedAnnouncement(figure)).toBe(true)
    expect(mixer.scheduleAnnouncement(6, figure)).toBe('speech')
    expect(context.speechDecodeCount).toBe(1)
  })
})
