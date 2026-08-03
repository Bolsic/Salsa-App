import { describe, expect, it } from 'vitest'
import { frameAtHalfBeat } from '../../src/core'

describe('audio frame timeline', () => {
  it.each([44_100, 48_000])('places every boundary from its absolute index at %i Hz', (sampleRate) => {
    const bpm = 180
    for (let index = 0; index < 20_000; index += 137) {
      expect(frameAtHalfBeat(index, sampleRate, bpm)).toBe(Math.round(index * sampleRate * 30 / bpm))
    }
  })

  it.each([44_100, 48_000])('does not accumulate rounding drift over 30 minutes at %i Hz', (sampleRate) => {
    for (const bpm of [80, 180, 240]) {
      const halfBeats = Math.floor(30 * 60 * bpm / 30)
      const finalFrame = frameAtHalfBeat(halfBeats, sampleRate, bpm)
      const idealFrame = halfBeats * sampleRate * 30 / bpm
      expect(Math.abs(finalFrame - idealFrame)).toBeLessThanOrEqual(0.5)
    }
  })
})

