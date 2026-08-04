import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PracticeSessionController, speechLeadTimeSeconds, type PracticeSessionAudio } from '../../src/audio/PracticeSessionController'
import type { Figure, PracticeConfig } from '../../src/core'
import type { SpeechAudioClip, SpeechPromptProvider } from '../../src/speech/types'

const figure: Figure = {
  id: 'enchufla',
  name: 'Enchufla',
  durationEightCounts: 1,
  selected: true,
  frequency: 'normal',
  practiceMode: 'rueda',
  spokenText: null,
  speechLocale: 'es-ES',
}

const config: PracticeConfig = {
  bpm: 240,
  sessionDurationMs: null,
  figures: [figure],
  practiceMode: 'rueda',
  rhythmPattern: 'salsa-three-two',
  basicGapRange: [1, 1],
  spokenCallsEnabled: true,
}

class FakeAudio implements PracticeSessionAudio {
  preparedFigures = new Set<string>()
  rhythmTimes: number[] = []
  cueTimes: number[] = []
  announcementTimes: number[] = []
  maxDurations: number[] = []
  order: string[] = []
  cancelCount = 0

  get currentTime(): number { return Date.now() / 1_000 }

  async prepare(): Promise<void> { this.order.push('audio-prepared') }
  beginSession(): void { this.order.push('session-began') }
  hasPreparedAnnouncement(value: Figure): boolean { return this.preparedFigures.has(value.id) }
  async prepareAnnouncement(value: Figure, _clip: SpeechAudioClip, maxDurationSeconds: number): Promise<boolean> {
    this.order.push(`decoded:${value.id}`)
    this.maxDurations.push(maxDurationSeconds)
    this.preparedFigures.add(value.id)
    return true
  }
  scheduleRhythm(atSeconds: number): void { this.rhythmTimes.push(atSeconds) }
  scheduleCue(atSeconds: number): void { this.cueTimes.push(atSeconds) }
  scheduleAnnouncement(atSeconds: number): 'speech' | 'fallback' {
    this.announcementTimes.push(atSeconds)
    if (this.preparedFigures.has(figure.id)) return 'speech'
    this.cueTimes.push(atSeconds)
    return 'fallback'
  }
  cancel(): void { this.cancelCount += 1 }
  async close(): Promise<void> { this.cancel() }
}

function clip(): SpeechAudioClip {
  return { key: 'speech-key', bytes: new ArrayBuffer(4), mimeType: 'audio/mpeg' }
}

function provider(getPrompt: SpeechPromptProvider['getPrompt']): SpeechPromptProvider {
  return { getPrompt }
}

describe('PracticeSessionController spoken calls', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-08-04T12:00:00Z'))
    vi.stubGlobal('window', {
      setInterval: globalThis.setInterval,
      clearInterval: globalThis.clearInterval,
    })
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => (
      globalThis.setTimeout(() => callback(performance.now()), 16) as unknown as number
    ))
    vi.stubGlobal('cancelAnimationFrame', (handle: number) => globalThis.clearTimeout(handle))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('prepares every selected prompt before beginning the audio timeline', async () => {
    const audio = new FakeAudio()
    const promptResolver: { current: ((value: SpeechAudioClip) => void) | null } = { current: null }
    const speech = provider(async () => {
      audio.order.push('prompt-requested')
      return await new Promise<SpeechAudioClip>((resolve) => { promptResolver.current = resolve })
    })
    const controller = new PracticeSessionController(() => undefined, speech, audio)

    const starting = controller.start(config)
    await vi.advanceTimersByTimeAsync(0)
    expect(audio.order).toEqual(['audio-prepared', 'prompt-requested'])

    promptResolver.current?.(clip())
    const result = await starting
    expect(result.started).toBe(true)
    expect(audio.order).toEqual([
      'audio-prepared',
      'prompt-requested',
      'decoded:enchufla',
      'audio-prepared',
      'session-began',
    ])
    expect(audio.maxDurations).toEqual([speechLeadTimeSeconds(config.bpm)])
    await controller.dispose()
  })

  it('schedules the called figure speech on the exact existing call half-beat', async () => {
    const audio = new FakeAudio()
    const speech = provider(vi.fn(async () => clip()))
    const controller = new PracticeSessionController(() => undefined, speech, audio)
    await controller.start(config)

    await vi.advanceTimersByTimeAsync(2_100)

    expect(audio.announcementTimes).toHaveLength(1)
    expect(audio.cueTimes).toEqual([])
    expect(audio.announcementTimes[0] - audio.rhythmTimes[0]).toBeCloseTo(15 * 30 / config.bpm, 6)
    await controller.dispose()
  })

  it('does not request prompts when spoken calls are disabled and keeps the cue', async () => {
    const audio = new FakeAudio()
    const getPrompt = vi.fn(async () => clip())
    const controller = new PracticeSessionController(() => undefined, provider(getPrompt), audio)
    await controller.start({ ...config, spokenCallsEnabled: false })

    await vi.advanceTimersByTimeAsync(2_100)

    expect(getPrompt).not.toHaveBeenCalled()
    expect(audio.announcementTimes).toEqual([])
    expect(audio.cueTimes).toHaveLength(1)
    await controller.dispose()
  })

  it('reports selected prompts as unavailable when no provider is configured', async () => {
    const audio = new FakeAudio()
    const controller = new PracticeSessionController(() => undefined, null, audio)

    const result = await controller.start(config)

    expect(result.unavailableFigureIds).toEqual(['enchufla'])
    await controller.dispose()
  })

  it('reuses decoded prompts after pause and resume', async () => {
    const audio = new FakeAudio()
    const getPrompt = vi.fn(async () => clip())
    const controller = new PracticeSessionController(() => undefined, provider(getPrompt), audio)
    await controller.start(config)
    controller.pause()

    await controller.resume(config)

    expect(getPrompt).toHaveBeenCalledTimes(1)
    expect(audio.order.filter((event) => event === 'decoded:enchufla')).toHaveLength(1)
    await controller.dispose()
  })

  it('aborts prompt preparation and never starts a stopped timeline', async () => {
    const audio = new FakeAudio()
    const preparationSignal: { current: AbortSignal | null } = { current: null }
    const speech = provider((_figure, signal) => {
      preparationSignal.current = signal
      return new Promise((resolve) => signal.addEventListener('abort', () => resolve(null), { once: true }))
    })
    const controller = new PracticeSessionController(() => undefined, speech, audio)

    const starting = controller.start(config)
    await vi.advanceTimersByTimeAsync(0)
    controller.stop()
    const result = await starting

    expect(preparationSignal.current?.aborted).toBe(true)
    expect(result.started).toBe(false)
    expect(audio.order).not.toContain('session-began')
    expect(audio.cancelCount).toBe(1)
    await controller.dispose()
  })
})
