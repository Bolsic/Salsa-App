import {
  CALL_HALF_BEAT,
  HALF_BEATS_PER_EIGHT_COUNT,
  MathRandomSource,
  PracticeEngine,
  halfBeatDurationSeconds,
  type PauseReason,
  type Figure,
  type PracticeClock,
  type PracticeConfig,
  type PracticeEvent,
  type PracticeSnapshot,
} from '../core'
import type { SpeechAudioClip, SpeechPreparationResult, SpeechPromptProvider } from '../speech/types'
import { WebAudioMixer } from './WebAudioMixer'

const LOOK_AHEAD_MS = 25
const SCHEDULE_HORIZON_SECONDS = 0.12
const START_DELAY_SECONDS = 0.06

interface Presentation {
  atSeconds: number
  snapshot: PracticeSnapshot
  events: PracticeEvent[]
}

class TimelineClock implements PracticeClock {
  value = 1
  nowMillis(): number { return this.value }
}

export interface PracticeSessionAudio {
  readonly currentTime: number
  prepare(): Promise<void>
  beginSession(): void
  hasPreparedAnnouncement(figure: Figure, maxDurationSeconds: number): boolean
  prepareAnnouncement(figure: Figure, clip: SpeechAudioClip, maxDurationSeconds: number): Promise<boolean>
  scheduleRhythm(
    atSeconds: number,
    snapshot: PracticeSnapshot,
    musicalHalfBeat: number,
    config: PracticeConfig,
  ): void
  scheduleCue(atSeconds: number): void
  scheduleAnnouncement(atSeconds: number, figure: Figure): 'speech' | 'fallback'
  cancel(): void
  close(): Promise<void>
}

export class PracticeSessionController {
  private readonly clock = new TimelineClock()
  private readonly mixer: PracticeSessionAudio
  private engine: PracticeEngine | null = null
  private config: PracticeConfig | null = null
  private nextPresentation: Presentation | null = null
  private presentationQueue: Presentation[] = []
  private nextTickTime = 0
  private musicalHalfBeat = 0
  private scheduleTimer: number | null = null
  private animationFrame: number | null = null
  private schedulingComplete = false
  private generation = 0
  private preparationAbort: AbortController | null = null

  constructor(
    private readonly onPresentation: (snapshot: PracticeSnapshot, events: PracticeEvent[]) => void,
    private readonly speechPromptProvider: SpeechPromptProvider | null = null,
    mixer?: PracticeSessionAudio,
  ) {
    this.mixer = mixer ?? new WebAudioMixer(() => this.pause('audio-focus-loss'))
  }

  async start(config: PracticeConfig): Promise<SpeechPreparationResult> {
    this.cancelPreparation()
    this.clearLoops()
    this.generation += 1
    const generation = this.generation
    this.config = config
    this.clock.value = 1
    this.engine = new PracticeEngine(config, this.clock, new MathRandomSource())
    const events = this.engine.start()
    this.onPresentation(this.engine.snapshot(), events)
    await this.mixer.prepare()
    const preparation = await this.prepareAnnouncements(config, generation)
    if (generation !== this.generation) return { ...preparation, started: false }
    await this.mixer.prepare()
    if (generation !== this.generation) return { ...preparation, started: false }
    this.beginAudioTimeline(events)
    return { ...preparation, started: true }
  }

  pause(reason: PauseReason = 'user'): void {
    const engine = this.engine
    if (!engine || !isActive(engine.snapshot())) return
    this.generation += 1
    this.cancelPreparation()
    this.clearLoops()
    this.mixer.cancel()
    const events = engine.pause(reason)
    this.onPresentation(engine.snapshot(), events)
  }

  async resume(config: PracticeConfig): Promise<SpeechPreparationResult> {
    const engine = this.engine
    if (!engine || engine.snapshot().phase !== 'paused') return { unavailableFigureIds: [], started: false }
    this.generation += 1
    this.cancelPreparation()
    const generation = this.generation
    this.config = config
    const events = engine.resume()
    this.onPresentation(engine.snapshot(), events)
    await this.mixer.prepare()
    const preparation = await this.prepareAnnouncements(config, generation)
    if (generation !== this.generation) return { ...preparation, started: false }
    await this.mixer.prepare()
    if (generation !== this.generation) return { ...preparation, started: false }
    this.beginAudioTimeline(events)
    return { ...preparation, started: true }
  }

  stop(): void {
    const engine = this.engine
    if (!engine) return
    this.generation += 1
    this.cancelPreparation()
    this.clearLoops()
    this.mixer.cancel()
    const events = engine.stop()
    this.onPresentation(engine.snapshot(), events)
  }

  async dispose(): Promise<void> {
    this.generation += 1
    this.cancelPreparation()
    this.clearLoops()
    this.engine = null
    await this.mixer.close()
  }

  private beginAudioTimeline(initialEvents: PracticeEvent[]): void {
    const engine = this.requireEngine()
    this.presentationQueue = []
    this.nextTickTime = this.mixer.currentTime + START_DELAY_SECONDS
    this.musicalHalfBeat = 0
    this.schedulingComplete = false
    this.nextPresentation = {
      atSeconds: this.nextTickTime,
      snapshot: engine.snapshot(),
      events: initialEvents,
    }
    this.mixer.beginSession()
    this.fillSchedule()
    this.scheduleTimer = window.setInterval(() => this.fillSchedule(), LOOK_AHEAD_MS)
    this.animationFrame = requestAnimationFrame(() => this.presentFrame())
  }

  private fillSchedule(): void {
    const config = this.config
    const engine = this.engine
    if (!config || !engine || this.schedulingComplete) return
    const halfBeatSeconds = halfBeatDurationSeconds(config.bpm)

    while (this.nextPresentation && this.nextTickTime < this.mixer.currentTime + SCHEDULE_HORIZON_SECONDS) {
      const current = this.nextPresentation
      this.mixer.scheduleRhythm(current.atSeconds, current.snapshot, this.musicalHalfBeat, config)
      const announcement = current.events.find((event) => event.type === 'figure-called')
      if (announcement?.type === 'figure-called') {
        if (config.spokenCallsEnabled) this.mixer.scheduleAnnouncement(current.atSeconds, announcement.figure)
        else this.mixer.scheduleCue(current.atSeconds)
      }
      this.presentationQueue.push(current)

      if (current.snapshot.phase === 'completed') {
        this.schedulingComplete = true
        if (this.scheduleTimer !== null) window.clearInterval(this.scheduleTimer)
        this.scheduleTimer = null
        this.nextPresentation = null
        break
      }

      this.nextTickTime += halfBeatSeconds
      this.clock.value += halfBeatSeconds * 1_000
      const events = engine.advanceHalfBeat()
      let nextMusicalHalfBeat = (this.musicalHalfBeat + 1) % 16
      if (events.some((event) => event.type === 'action-started' && event.action.type === 'basic')) {
        nextMusicalHalfBeat = 0
      }
      this.musicalHalfBeat = nextMusicalHalfBeat
      this.nextPresentation = {
        atSeconds: this.nextTickTime,
        snapshot: engine.snapshot(),
        events,
      }
    }
  }

  private presentFrame(): void {
    const now = this.mixer.currentTime
    let latest: Presentation | null = null
    while (this.presentationQueue.length > 0 && this.presentationQueue[0].atSeconds <= now + 0.008) {
      latest = this.presentationQueue.shift() ?? null
    }
    if (latest) {
      this.onPresentation(latest.snapshot, latest.events)
      if (latest.snapshot.phase === 'completed') {
        this.mixer.cancel()
        this.clearLoops()
        return
      }
    }
    this.animationFrame = requestAnimationFrame(() => this.presentFrame())
  }

  private clearLoops(): void {
    if (this.scheduleTimer !== null) window.clearInterval(this.scheduleTimer)
    if (this.animationFrame !== null) cancelAnimationFrame(this.animationFrame)
    this.scheduleTimer = null
    this.animationFrame = null
    this.presentationQueue = []
    this.nextPresentation = null
    this.schedulingComplete = false
  }

  private async prepareAnnouncements(
    config: PracticeConfig,
    generation: number,
  ): Promise<Pick<SpeechPreparationResult, 'unavailableFigureIds'>> {
    if (!config.spokenCallsEnabled) return { unavailableFigureIds: [] }
    const selectedFigures = uniqueSelectedFigures(config.figures)
    if (!this.speechPromptProvider) return { unavailableFigureIds: selectedFigures.map((figure) => figure.id) }

    const controller = new AbortController()
    this.preparationAbort = controller
    const unavailableFigureIds: string[] = []
    const maxDurationSeconds = speechLeadTimeSeconds(config.bpm)

    for (const figure of selectedFigures) {
      if (generation !== this.generation || controller.signal.aborted) break
      if (this.mixer.hasPreparedAnnouncement(figure, maxDurationSeconds)) continue

      try {
        const clip = await this.speechPromptProvider.getPrompt(figure, controller.signal)
        if (generation !== this.generation || controller.signal.aborted) break
        if (!clip || !await this.mixer.prepareAnnouncement(figure, clip, maxDurationSeconds)) {
          unavailableFigureIds.push(figure.id)
        }
      } catch {
        if (controller.signal.aborted || generation !== this.generation) break
        unavailableFigureIds.push(figure.id)
      }
    }

    if (this.preparationAbort === controller) this.preparationAbort = null
    return { unavailableFigureIds }
  }

  private cancelPreparation(): void {
    this.preparationAbort?.abort()
    this.preparationAbort = null
  }

  private requireEngine(): PracticeEngine {
    if (!this.engine) throw new Error('Practice has not started.')
    return this.engine
  }
}

/** Time from the call on count 4-and to the following count 1. */
export function speechLeadTimeSeconds(bpm: number): number {
  return (HALF_BEATS_PER_EIGHT_COUNT - CALL_HALF_BEAT) * halfBeatDurationSeconds(bpm)
}

function uniqueSelectedFigures(figures: readonly Figure[]): Figure[] {
  const unique = new Map<string, Figure>()
  for (const figure of figures) {
    if (figure.selected && !unique.has(figure.id)) unique.set(figure.id, figure)
  }
  return [...unique.values()]
}

function isActive(snapshot: PracticeSnapshot): boolean {
  return snapshot.phase === 'count-in' || snapshot.phase === 'basic' || snapshot.phase === 'figure'
}
