import type {
  CompletionReason,
  Figure,
  PauseReason,
  PracticeAction,
  PracticeClock,
  PracticeConfig,
  PracticeEvent,
  PracticeSnapshot,
  RandomSource,
} from './types'
import { validatePracticeConfig } from './types'

export const HALF_BEATS_PER_EIGHT_COUNT = 16
export const CALL_HALF_BEAT = 7
export const COUNT_IN_HALF_BEATS = 8

/** Deterministic half-beat state machine with no browser or React dependencies. */
export class PracticeEngine {
  private readonly selectedFigures: Figure[]
  private phase: PracticeSnapshot['phase'] = 'idle'
  private tickInPhase = 0
  private basicEightCountsRemaining = 0
  private activeFigure: Figure | null = null
  private calledFigure: Figure | null = null
  private lastFigureId: string | null = null
  private activeElapsedMs = 0
  private lastObservedMs: number | null = null
  private timerExpired = false
  private stopAtBasicBoundary = false
  private finishCalledFigure = false
  private resumeWithSingleBasic = false
  private currentSnapshot: PracticeSnapshot = emptySnapshot()

  constructor(
    private readonly config: PracticeConfig,
    private readonly clock: PracticeClock,
    private readonly random: RandomSource,
  ) {
    validatePracticeConfig(config)
    this.selectedFigures = config.figures.filter((figure) => figure.selected)
  }

  snapshot(): PracticeSnapshot {
    return { ...this.currentSnapshot }
  }

  start(): PracticeEvent[] {
    if (this.phase !== 'idle') throw new Error('A practice engine can only be started once.')
    this.lastObservedMs = this.clock.nowMillis()
    return this.beginCountIn(false)
  }

  advanceHalfBeat(): PracticeEvent[] {
    if (this.phase === 'idle' || this.phase === 'paused' || this.phase === 'completed') return []
    this.accountForActiveTime()
    this.updateTimerState()
    this.tickInPhase += 1

    const events: PracticeEvent[] = []
    if (this.phase === 'count-in') this.advanceCountIn(events)
    else if (this.phase === 'basic') this.advanceBasic(events)
    else if (this.phase === 'figure') this.advanceFigure(events)
    this.publishSnapshot()
    return events
  }

  pause(reason: PauseReason): PracticeEvent[] {
    if (this.phase !== 'count-in' && this.phase !== 'basic' && this.phase !== 'figure') return []
    this.accountForActiveTime()
    this.phase = 'paused'
    this.tickInPhase = 0
    this.activeFigure = null
    this.calledFigure = null
    this.stopAtBasicBoundary = false
    this.finishCalledFigure = false
    this.publishSnapshot()
    return [{ type: 'paused', reason }]
  }

  resume(): PracticeEvent[] {
    if (this.phase !== 'paused') throw new Error('Only a paused session can resume.')
    this.lastObservedMs = this.clock.nowMillis()
    return this.beginCountIn(true)
  }

  stop(): PracticeEvent[] {
    if (this.phase === 'completed') return []
    this.accountForActiveTime()
    return [this.complete('user')]
  }

  private beginCountIn(isResume: boolean): PracticeEvent[] {
    this.phase = 'count-in'
    this.tickInPhase = 0
    this.resumeWithSingleBasic = isResume
    this.activeFigure = null
    this.calledFigure = null
    const action: PracticeAction = { type: 'count-in' }
    this.publishSnapshot(action, 4)
    return [
      { type: 'action-started', action },
      { type: 'count-changed', count: 4 },
    ]
  }

  private advanceCountIn(events: PracticeEvent[]): void {
    if (this.tickInPhase >= COUNT_IN_HALF_BEATS) {
      this.beginBasic(this.resumeWithSingleBasic ? 1 : this.randomGap(), events)
      this.resumeWithSingleBasic = false
    } else if (this.tickInPhase % 2 === 0) {
      events.push({ type: 'count-changed', count: 4 - this.tickInPhase / 2 })
    }
  }

  private beginBasic(eightCounts: number, events: PracticeEvent[]): void {
    this.phase = 'basic'
    this.tickInPhase = 0
    this.basicEightCountsRemaining = eightCounts
    this.activeFigure = null
    this.calledFigure = null
    const action: PracticeAction = { type: 'basic' }
    events.push({ type: 'action-started', action }, { type: 'count-changed', count: 1 })
    this.publishSnapshot(action, 1)
  }

  private advanceBasic(events: PracticeEvent[]): void {
    const tickInEightCount = this.tickInPhase % HALF_BEATS_PER_EIGHT_COUNT

    if (tickInEightCount === CALL_HALF_BEAT && this.basicEightCountsRemaining === 1 && !this.timerExpired) {
      this.calledFigure = this.chooseFigure()
      events.push({ type: 'figure-called', figure: this.calledFigure })
    }

    if (tickInEightCount === 0) {
      this.basicEightCountsRemaining -= 1
      if (this.stopAtBasicBoundary) {
        events.push(this.complete('timer'))
        return
      }
      if (this.basicEightCountsRemaining === 0) {
        if (this.calledFigure) this.beginFigure(this.calledFigure, events)
        else if (this.timerExpired) events.push(this.complete('timer'))
        else this.beginBasic(this.randomGap(), events)
        return
      }
    }

    if (tickInEightCount % 2 === 0) {
      events.push({ type: 'count-changed', count: tickInEightCount / 2 + 1 })
    }
  }

  private beginFigure(figure: Figure, events: PracticeEvent[]): void {
    this.phase = 'figure'
    this.tickInPhase = 0
    this.activeFigure = figure
    this.calledFigure = null
    this.lastFigureId = figure.id
    const action: PracticeAction = { type: 'figure', figure }
    events.push({ type: 'action-started', action }, { type: 'count-changed', count: 1 })
    this.publishSnapshot(action, 1)
  }

  private advanceFigure(events: PracticeEvent[]): void {
    const totalHalfBeats = this.requireActiveFigure().durationEightCounts * HALF_BEATS_PER_EIGHT_COUNT
    if (this.tickInPhase >= totalHalfBeats) {
      if (this.timerExpired || this.finishCalledFigure) events.push(this.complete('timer'))
      else this.beginBasic(this.randomGap(), events)
      return
    }

    if (this.tickInPhase % 2 === 0) {
      events.push({ type: 'count-changed', count: (this.tickInPhase / 2) % 8 + 1 })
    }
  }

  private chooseFigure(): Figure {
    const candidates = this.selectedFigures.length > 1
      ? this.selectedFigures.filter((figure) => figure.id !== this.lastFigureId)
      : this.selectedFigures
    return candidates[this.random.nextInt(0, candidates.length)]
  }

  private randomGap(): number {
    const [minimum, maximum] = this.config.basicGapRange
    return this.random.nextInt(minimum, maximum + 1)
  }

  private accountForActiveTime(): void {
    const now = this.clock.nowMillis()
    if (this.lastObservedMs !== null && this.phase !== 'paused' && this.phase !== 'idle' && this.phase !== 'completed') {
      this.activeElapsedMs += Math.max(0, now - this.lastObservedMs)
    }
    this.lastObservedMs = now
  }

  private updateTimerState(): void {
    const duration = this.config.sessionDurationMs
    if (duration === null || this.timerExpired || this.activeElapsedMs < duration) return
    this.timerExpired = true
    if (this.phase === 'basic') {
      if (this.calledFigure === null) this.stopAtBasicBoundary = true
      else this.finishCalledFigure = true
    } else if (this.phase === 'figure') this.finishCalledFigure = true
    else if (this.phase === 'count-in') this.stopAtBasicBoundary = true
  }

  private complete(reason: CompletionReason): PracticeEvent {
    this.phase = 'completed'
    this.tickInPhase = 0
    this.activeFigure = null
    this.calledFigure = null
    this.publishSnapshot(null, null)
    return { type: 'completed', reason }
  }

  private publishSnapshot(action = this.currentAction(), count = this.currentCount()): void {
    this.currentSnapshot = {
      phase: this.phase,
      action,
      count,
      calledFigure: this.calledFigure,
      activeElapsedMs: Math.floor(this.activeElapsedMs),
    }
  }

  private currentAction(): PracticeAction | null {
    if (this.phase === 'count-in') return { type: 'count-in' }
    if (this.phase === 'basic') return { type: 'basic' }
    if (this.phase === 'figure' && this.activeFigure) return { type: 'figure', figure: this.activeFigure }
    return null
  }

  private currentCount(): number | null {
    if (this.phase === 'count-in') {
      return this.tickInPhase < COUNT_IN_HALF_BEATS ? 4 - Math.floor(this.tickInPhase / 2) : 1
    }
    if (this.phase === 'basic' || this.phase === 'figure') return Math.floor(this.tickInPhase / 2) % 8 + 1
    return null
  }

  private requireActiveFigure(): Figure {
    if (!this.activeFigure) throw new Error('No active figure.')
    return this.activeFigure
  }
}

function emptySnapshot(): PracticeSnapshot {
  return {
    phase: 'idle',
    action: null,
    count: null,
    calledFigure: null,
    activeElapsedMs: 0,
  }
}

