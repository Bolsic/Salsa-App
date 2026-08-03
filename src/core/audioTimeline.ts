export function halfBeatDurationSeconds(bpm: number): number {
  return 30 / bpm
}

/** Calculates from the absolute index, preventing cumulative rounding drift. */
export function frameAtHalfBeat(index: number, sampleRate: number, bpm: number): number {
  if (!Number.isInteger(index) || index < 0) throw new Error('Half-beat index must be a non-negative integer.')
  if (sampleRate <= 0 || bpm <= 0) throw new Error('Sample rate and BPM must be positive.')
  return Math.round((index * sampleRate * 30) / bpm)
}

