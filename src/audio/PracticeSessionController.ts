import {
  MathRandomSource,
  PracticeEngine,
  halfBeatDurationSeconds,
  type PauseReason,
  type PracticeClock,
  type PracticeConfig,
  type PracticeEvent,
  type PracticeSnapshot,
} from '../core'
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

export class PracticeSessionController {
  private readonly clock = new TimelineClock()
  private readonly mixer = new WebAudioMixer(() => this.pause('audio-focus-loss'))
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

  constructor(private readonly onPresentation: (snapshot: PracticeSnapshot, events: PracticeEvent[]) => void) {}

  async start(config: PracticeConfig): Promise<void> {
    this.clearLoops()
    this.generation += 1
    const generation = this.generation
    this.config = config
    this.clock.value = 1
    this.engine = new PracticeEngine(config, this.clock, new MathRandomSource())
    const events = this.engine.start()
    this.onPresentation(this.engine.snapshot(), events)
    await this.mixer.prepare()
    if (generation !== this.generation) return
    this.beginAudioTimeline(events)
  }

  pause(reason: PauseReason = 'user'): void {
    const engine = this.engine
    if (!engine || !isActive(engine.snapshot())) return
    this.generation += 1
    this.clearLoops()
    this.mixer.cancel()
    const events = engine.pause(reason)
    this.onPresentation(engine.snapshot(), events)
  }

  async resume(config: PracticeConfig): Promise<void> {
    const engine = this.engine
    if (!engine || engine.snapshot().phase !== 'paused') return
    this.generation += 1
    const generation = this.generation
    this.config = config
    const events = engine.resume()
    this.onPresentation(engine.snapshot(), events)
    await this.mixer.prepare()
    if (generation !== this.generation) return
    this.beginAudioTimeline(events)
  }

  stop(): void {
    const engine = this.engine
    if (!engine) return
    this.generation += 1
    this.clearLoops()
    this.mixer.cancel()
    const events = engine.stop()
    this.onPresentation(engine.snapshot(), events)
  }

  async dispose(): Promise<void> {
    this.generation += 1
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
      if (current.events.some((event) => event.type === 'figure-called')) {
        this.mixer.scheduleCue(current.atSeconds)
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

  private requireEngine(): PracticeEngine {
    if (!this.engine) throw new Error('Practice has not started.')
    return this.engine
  }
}

function isActive(snapshot: PracticeSnapshot): boolean {
  return snapshot.phase === 'count-in' || snapshot.phase === 'basic' || snapshot.phase === 'figure'
}

