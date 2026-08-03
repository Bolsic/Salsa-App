import type { RandomSource } from './types'

export class MathRandomSource implements RandomSource {
  nextInt(fromInclusive: number, untilExclusive: number): number {
    return fromInclusive + Math.floor(Math.random() * (untilExclusive - fromInclusive))
  }
}

/** Small deterministic generator used by tests and reproducible sessions. */
export class SeededRandomSource implements RandomSource {
  private state: number

  constructor(seed: number) {
    this.state = seed >>> 0 || 0x6d2b79f5
  }

  nextInt(fromInclusive: number, untilExclusive: number): number {
    if (untilExclusive <= fromInclusive) throw new Error('Random range must not be empty.')
    this.state += 0x6d2b79f5
    let value = this.state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    const fraction = ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296
    return fromInclusive + Math.floor(fraction * (untilExclusive - fromInclusive))
  }
}

