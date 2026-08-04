import type { Figure, SpeechLocale } from '../core'

export const SPEECH_OUTPUT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3'
export const SPEECH_RATE = '+15%'
export const SPEECH_SCHEMA_VERSION = 1

export const SPEECH_VOICES: Readonly<Record<SpeechLocale, string>> = {
  'en-US': 'en-US-AvaNeural',
  'es-ES': 'es-ES-ElviraNeural',
  'sr-Latn-RS': 'sr-Latn-RS-SophieNeural',
  'sr-RS': 'sr-RS-SophieNeural',
}

export interface SpeechAudioClip {
  key: string
  bytes: ArrayBuffer
  mimeType: string
}

export interface SpeechPromptProvider {
  getPrompt(figure: Figure, signal: AbortSignal): Promise<SpeechAudioClip | null>
}

export interface SpeechPreparationResult {
  unavailableFigureIds: string[]
  started: boolean
}

export function figureSpeechText(figure: Pick<Figure, 'name' | 'spokenText'>): string {
  return figure.spokenText?.trim() || figure.name.trim()
}
