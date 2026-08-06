import { describe, expect, it } from 'vitest'
import {
  CALL_HALF_BEAT,
  PracticeEngine,
  SeededRandomSource,
  type Figure,
  type PracticeClock,
  type PracticeConfig,
  type PracticeEvent,
  type RandomSource,
} from '../../src/core'

const figures: Figure[] = [
  { id: 'one', name: 'Enchufla', durationEightCounts: 1, selected: true, frequency: 'normal', practiceMode: 'rueda', spokenText: null, speechLocale: 'es-ES' },
  { id: 'two', name: 'Dile que no', durationEightCounts: 2, selected: true, frequency: 'normal', practiceMode: 'rueda', spokenText: null, speechLocale: 'es-ES' },
]

describe('PracticeEngine', () => {
  it('calls a figure at beat position 2.5 and starts it on the following count 1', () => {
    const fixture = createFixture([0, 0])
    fixture.engine.start()
    fixture.advance(8)

    expect(fixture.advance(2).flat().filter(isFigureCall)).toHaveLength(0)
    const callEvents = fixture.advance(1)[0]
    expect(callEvents.find(isFigureCall)?.figure.id).toBe('one')
    expect(CALL_HALF_BEAT).toBe(3)

    const boundaryEvents = fixture.advance(13).at(-1) ?? []
    expect(boundaryEvents.find((event) => event.type === 'action-started')?.action.type).toBe('figure')
    expect(fixture.engine.snapshot().count).toBe(1)
  })

  it('honors a two-eight-count figure duration', () => {
    const fixture = createFixture([0, 1, 0])
    fixture.engine.start()
    fixture.advance(8 + 16)
    expect(fixture.engine.snapshot().action).toMatchObject({ type: 'figure', figure: { id: 'two' } })

    fixture.advance(31)
    expect(fixture.engine.snapshot().phase).toBe('figure')
    fixture.advance(1)
    expect(fixture.engine.snapshot().phase).toBe('basic')
  })

  it('requests a uniform inclusive gap from 1 through 3', () => {
    const random = new FakeRandom([2, 0])
    const fixture = createFixture([], { random })
    fixture.engine.start()
    fixture.advance(8)
    expect(random.ranges[0]).toEqual([1, 4])
    fixture.advance(16 * 3)
    expect(fixture.engine.snapshot().phase).toBe('figure')
  })

  it('avoids an immediate repeat when multiple figures are selected', () => {
    const fixture = createFixture(Array(8).fill(0))
    fixture.engine.start()
    fixture.advance(8 + 16)
    const first = figureId(fixture.engine)
    fixture.advance(16 + 16)
    const second = figureId(fixture.engine)
    expect(second).not.toBe(first)
  })

  it('freezes elapsed time on pause and resumes through one basic eight-count', () => {
    const fixture = createFixture([0, 0, 0])
    fixture.engine.start()
    fixture.advance(12)
    fixture.engine.pause('user')
    const elapsed = fixture.engine.snapshot().activeElapsedMs
    fixture.clock.value += 60_000
    fixture.engine.advanceHalfBeat()
    expect(fixture.engine.snapshot().activeElapsedMs).toBe(elapsed)

    fixture.engine.resume()
    fixture.advance(8)
    expect(fixture.engine.snapshot().phase).toBe('basic')
    fixture.advance(2)
    expect(fixture.engine.advanceHalfBeat().some(isFigureCall)).toBe(true)
  })

  it('stops at a basic boundary when the timer expires before an announcement', () => {
    const fixture = createFixture([1, 0], { durationMs: 2_000, bpm: 120 })
    fixture.engine.start()
    fixture.advance(16)
    while (fixture.engine.snapshot().phase !== 'completed') fixture.advance(1)
    expect(fixture.engine.snapshot()).toMatchObject({ phase: 'completed', action: null, count: null })
  })

  it('finishes a figure announced before timer expiration', () => {
    const fixture = createFixture([0, 0], { durationMs: 4_000, bpm: 120 })
    fixture.engine.start()
    fixture.advance(8 + 7)
    expect(fixture.engine.snapshot().calledFigure?.id).toBe('one')
    fixture.advance(9)
    expect(fixture.engine.snapshot().phase).toBe('figure')
    fixture.advance(16)
    expect(fixture.engine.snapshot().phase).toBe('completed')
  })

  it('produces identical event sequences from the same seed', () => {
    const sequence = (seed: number) => {
      const clock = new FakeClock()
      const engine = new PracticeEngine(defaultConfig(), clock, new SeededRandomSource(seed))
      const calls: string[] = []
      engine.start()
      for (let index = 0; index < 500; index += 1) {
        clock.value += 100
        const call = engine.advanceHalfBeat().find(isFigureCall)
        if (call) calls.push(`${index}:${call.figure.id}`)
      }
      return calls
    }
    expect(sequence(42)).toEqual(sequence(42))
    expect(sequence(42)).not.toEqual(sequence(43))
  })
})

class FakeClock implements PracticeClock {
  value = 1
  nowMillis(): number { return this.value }
}

class FakeRandom implements RandomSource {
  private index = 0
  readonly ranges: [number, number][] = []
  constructor(private readonly values: number[]) {}
  nextInt(fromInclusive: number, untilExclusive: number): number {
    this.ranges.push([fromInclusive, untilExclusive])
    const value = this.values[this.index++] ?? 0
    return fromInclusive + ((value % (untilExclusive - fromInclusive)) + untilExclusive - fromInclusive) % (untilExclusive - fromInclusive)
  }
}

function createFixture(
  randomValues: number[],
  options: { durationMs?: number | null; bpm?: number; random?: FakeRandom } = {},
) {
  const clock = new FakeClock()
  const bpm = options.bpm ?? 180
  const engine = new PracticeEngine(
    defaultConfig(bpm, options.durationMs ?? null),
    clock,
    options.random ?? new FakeRandom(randomValues),
  )
  return {
    clock,
    engine,
    advance(ticks: number): PracticeEvent[][] {
      return Array.from({ length: ticks }, () => {
        clock.value += 30_000 / bpm
        return engine.advanceHalfBeat()
      })
    },
  }
}

function defaultConfig(bpm = 180, durationMs: number | null = null): PracticeConfig {
  return {
    bpm,
    sessionDurationMs: durationMs,
    figures,
    practiceMode: 'rueda',
    rhythmPattern: 'salsa-three-two',
    basicGapRange: [1, 3],
    spokenCallsEnabled: true,
  }
}

function isFigureCall(event: PracticeEvent): event is Extract<PracticeEvent, { type: 'figure-called' }> {
  return event.type === 'figure-called'
}

function figureId(engine: PracticeEngine): string | undefined {
  const action = engine.snapshot().action
  return action?.type === 'figure' ? action.figure.id : undefined
}
