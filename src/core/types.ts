export type FrequencyLevel = 'rare' | 'normal' | 'frequent'
export type RhythmPattern = 'salsa-two-three' | 'salsa-three-two' | 'metronome'
export type PracticeMode = 'rueda' | 'solo'
export type SpeechLocale = 'en-US' | 'es-ES' | 'sr-Latn-RS' | 'sr-RS'
export type PauseReason = 'user' | 'background' | 'audio-focus-loss'
export type CompletionReason = 'timer' | 'user'
export type EnginePhase = 'idle' | 'count-in' | 'basic' | 'figure' | 'paused' | 'completed'

export interface Figure {
  id: string
  name: string
  durationEightCounts: number
  selected: boolean
  frequency: FrequencyLevel
  practiceMode: PracticeMode
  spokenText: string | null
  speechLocale: SpeechLocale
}

export interface FigurePreset {
  id: string
  name: string
  figureIds: string[]
  practiceMode: PracticeMode
}

export interface PracticeConfig {
  bpm: number
  sessionDurationMs: number | null
  figures: Figure[]
  practiceMode: PracticeMode
  rhythmPattern: RhythmPattern
  basicGapRange: readonly [number, number]
  spokenCallsEnabled: boolean
}

export type PracticeAction =
  | { type: 'count-in' }
  | { type: 'basic' }
  | { type: 'figure'; figure: Figure }

export type PracticeEvent =
  | { type: 'action-started'; action: PracticeAction }
  | { type: 'count-changed'; count: number }
  | { type: 'figure-called'; figure: Figure }
  | { type: 'paused'; reason: PauseReason }
  | { type: 'completed'; reason: CompletionReason }

export interface PracticeSnapshot {
  phase: EnginePhase
  action: PracticeAction | null
  count: number | null
  calledFigure: Figure | null
  activeElapsedMs: number
}

export interface PracticeClock {
  nowMillis(): number
}

export interface RandomSource {
  nextInt(fromInclusive: number, untilExclusive: number): number
}

export interface RhythmOutput {
  prepare(): Promise<void>
  scheduleRhythm(
    atSeconds: number,
    snapshot: PracticeSnapshot,
    musicalHalfBeat: number,
    config: PracticeConfig,
  ): void
  cancel(): void
}

export interface AnnouncementOutput {
  scheduleAnnouncement(atSeconds: number, figure: Figure): 'speech' | 'fallback'
  cancel(): void
}

export const SPEECH_LOCALES: readonly SpeechLocale[] = ['en-US', 'es-ES', 'sr-Latn-RS', 'sr-RS']

export function validateFigure(
  figure: Pick<Figure, 'name' | 'durationEightCounts'> & Partial<Pick<Figure, 'spokenText' | 'speechLocale'>>,
): void {
  if (!figure.name.trim()) throw new Error('Figure name must not be blank.')
  if (!Number.isInteger(figure.durationEightCounts) || figure.durationEightCounts < 1 || figure.durationEightCounts > 16) {
    throw new Error('Figure duration must be between 1 and 16 eight-counts.')
  }
  if (figure.spokenText !== undefined && figure.spokenText !== null && figure.spokenText.trim().length > 80) {
    throw new Error('Spoken call must be 80 characters or fewer.')
  }
  if (figure.speechLocale !== undefined && !SPEECH_LOCALES.includes(figure.speechLocale)) {
    throw new Error('Choose a supported pronunciation language.')
  }
}

export function validatePracticeConfig(config: PracticeConfig): void {
  if (!Number.isInteger(config.bpm) || config.bpm < 80 || config.bpm > 240) {
    throw new Error('BPM must be between 80 and 240.')
  }
  if (config.sessionDurationMs !== null && config.sessionDurationMs <= 0) {
    throw new Error('Session duration must be positive or open-ended.')
  }
  if (!config.figures.some((figure) => figure.selected)) {
    throw new Error('Select at least one figure before starting.')
  }
  if (config.figures.some((figure) => figure.practiceMode !== config.practiceMode)) {
    throw new Error('Practice figures must belong to the selected practice type.')
  }
  const [minimum, maximum] = config.basicGapRange
  if (!Number.isInteger(minimum) || !Number.isInteger(maximum) || minimum < 1 || maximum < minimum) {
    throw new Error('The basic gap range must contain positive values.')
  }
}
