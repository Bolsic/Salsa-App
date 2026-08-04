import type { SupabaseClient } from '@supabase/supabase-js'
import type { Figure } from '../core'
import {
  deleteSpeechAudio,
  getSpeechAudio,
  MAX_SPEECH_AUDIO_BYTES,
  putSpeechAudio,
  type SalsaDatabase,
} from '../data'
import {
  SPEECH_OUTPUT_FORMAT,
  SPEECH_RATE,
  SPEECH_SCHEMA_VERSION,
  SPEECH_VOICES,
  figureSpeechText,
  type SpeechAudioClip,
  type SpeechPromptProvider,
} from './types'

const STARTER_REQUESTS = new Map<string, { text: string; locale: Figure['speechLocale']; practiceMode: Figure['practiceMode'] }>([
  ['starter-guapea', { text: 'Guapea', locale: 'es-ES', practiceMode: 'rueda' }],
  ['starter-dile-que-no', { text: 'Dile que no', locale: 'es-ES', practiceMode: 'rueda' }],
  ['starter-enchufla', { text: 'Enchufla', locale: 'es-ES', practiceMode: 'rueda' }],
  ['starter-vacilala', { text: 'Vacílala', locale: 'es-ES', practiceMode: 'rueda' }],
  ['starter-exhibela', { text: 'Exhibela', locale: 'es-ES', practiceMode: 'rueda' }],
  ['starter-enchufla-doble', { text: 'Enchufla doble', locale: 'es-ES', practiceMode: 'rueda' }],
  ['starter-solo-echo', { text: 'Echo', locale: 'en-US', practiceMode: 'solo' }],
  ['starter-solo-son', { text: 'Son', locale: 'es-ES', practiceMode: 'solo' }],
  ['starter-solo-cumbia', { text: 'Cumbia', locale: 'es-ES', practiceMode: 'solo' }],
])

export class SpeechAudioRepository implements SpeechPromptProvider {
  private readonly pending = new Map<string, Promise<SpeechAudioClip | null>>()

  constructor(
    private readonly db: SalsaDatabase,
    private readonly client: SupabaseClient | null,
    private readonly userId: string | null,
  ) {}

  async getPrompt(figure: Figure, signal: AbortSignal): Promise<SpeechAudioClip | null> {
    throwIfAborted(signal)
    if (!this.userId && !isGuestStarterSpeech(figure)) return null
    const text = normalizeSpeechText(figureSpeechText(figure))
    const key = await speechCacheKey(text, figure.speechLocale)
    throwIfAborted(signal)

    const cached = await this.readCached(key)
    if (cached) return cached
    if (!this.client) return null

    let request = this.pending.get(key)
    if (!request) {
      request = this.fetchAndCache(key, figure.id, text, figure.speechLocale)
      this.pending.set(key, request)
      void request.finally(() => {
        if (this.pending.get(key) === request) this.pending.delete(key)
      })
    }
    return raceAbort(request, signal)
  }

  private async readCached(key: string): Promise<SpeechAudioClip | null> {
    try {
      const record = await getSpeechAudio(key, this.db)
      if (!record) return null
      const bytes = await record.blob.arrayBuffer()
      if (bytes.byteLength === 0) {
        await deleteSpeechAudio(key, this.db)
        return null
      }
      return { key, bytes, mimeType: record.mimeType }
    } catch {
      await deleteSpeechAudio(key, this.db).catch(() => undefined)
      return null
    }
  }

  private async fetchAndCache(
    key: string,
    figureId: string,
    text: string,
    locale: Figure['speechLocale'],
  ): Promise<SpeechAudioClip | null> {
    try {
      const { data, error } = await this.client!.functions.invoke('synthesize-figure', {
        body: { figureId, text, locale },
      })
      if (error || !isBlob(data) || data.type !== 'application/octet-stream' || data.size === 0 || data.size > MAX_SPEECH_AUDIO_BYTES) return null
      const bytes = await data.arrayBuffer()
      if (bytes.byteLength === 0) return null
      const clip = { key, bytes, mimeType: 'audio/mpeg' as const }
      await putSpeechAudio({
        key,
        blob: data,
        mimeType: 'audio/mpeg',
        byteLength: bytes.byteLength,
      }, this.db).catch(() => undefined)
      return clip
    } catch {
      return null
    }
  }
}

export async function speechCacheKey(text: string, locale: Figure['speechLocale']): Promise<string> {
  const normalized = normalizeSpeechText(text)
  const source = [
    `schema=${SPEECH_SCHEMA_VERSION}`,
    `format=${SPEECH_OUTPUT_FORMAT}`,
    `rate=${SPEECH_RATE}`,
    `voice=${SPEECH_VOICES[locale]}`,
    `locale=${locale}`,
    `text=${normalized}`,
  ].join('\n')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source))
  return `speech-${[...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, '0')).join('')}`
}

function normalizeSpeechText(text: string): string {
  return text.normalize('NFC').trim().replace(/\s+/g, ' ')
}

export function isGuestStarterSpeech(figure: Figure): boolean {
  const starter = STARTER_REQUESTS.get(figure.id)
  return starter !== undefined
    && figure.name === starter.text
    && figure.spokenText === null
    && figure.speechLocale === starter.locale
    && figure.practiceMode === starter.practiceMode
    && normalizeSpeechText(figureSpeechText(figure)) === starter.text
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new DOMException('The speech request was aborted.', 'AbortError')
}

function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new DOMException('The speech request was aborted.', 'AbortError'))
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new DOMException('The speech request was aborted.', 'AbortError'))
    signal.addEventListener('abort', abort, { once: true })
    void promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

function isBlob(value: unknown): value is Blob {
  return typeof value === 'object' && value !== null
    && typeof (value as Blob).size === 'number'
    && typeof (value as Blob).type === 'string'
    && typeof (value as Blob).arrayBuffer === 'function'
}
