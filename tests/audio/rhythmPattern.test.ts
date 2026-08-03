import { describe, expect, it } from 'vitest'
import { rhythmVoicesAtHalfBeat } from '../../src/audio/WebAudioMixer'

describe('metronome rhythm', () => {
  it('clicks once on each count and stays silent between counts', () => {
    const voices = Array.from({ length: 16 }, (_, halfBeat) => rhythmVoicesAtHalfBeat('metronome', halfBeat))
    expect(voices.filter((voice) => voice.length > 0)).toHaveLength(8)
    for (let halfBeat = 1; halfBeat < 16; halfBeat += 2) expect(voices[halfBeat]).toEqual([])
  })

  it('accents counts 1 and 5 only', () => {
    const voices = Array.from({ length: 16 }, (_, halfBeat) => rhythmVoicesAtHalfBeat('metronome', halfBeat))
    expect(voices[0]).toEqual(['metronome-accent'])
    expect(voices[8]).toEqual(['metronome-accent'])
    for (const halfBeat of [2, 4, 6, 10, 12, 14]) {
      expect(voices[halfBeat]).toEqual(['metronome-tick'])
    }
  })

  it('does not include salsa percussion in metronome mode', () => {
    const fullEightCount = Array.from({ length: 16 }, (_, halfBeat) => rhythmVoicesAtHalfBeat('metronome', halfBeat)).flat()
    expect(fullEightCount).not.toContain('clave')
    expect(fullEightCount).not.toContain('conga-slap')
    expect(fullEightCount).not.toContain('conga-open')
  })
})
