export const SPEECH_CACHE_VERSION = 'v1'
export const SPEECH_CACHE_BUCKET = 'speech-audio-cache'
export const AZURE_OUTPUT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3'
export const SPEECH_RATE = '+15%'
export const MAX_TEXT_CHARACTERS = 80
export const MAX_REQUEST_BYTES = 2_048
export const MAX_AUDIO_BYTES = 1_500_000

export const allowedLocales = ['en-US', 'es-ES', 'sr-Latn-RS', 'sr-RS'] as const
export type SpeechLocale = (typeof allowedLocales)[number]

export type SpeechRequest = {
  figureId: string
  text: string
  locale: SpeechLocale
}

export const voiceForLocale: Readonly<Record<SpeechLocale, string>> = {
  'en-US': 'en-US-AvaNeural',
  'es-ES': 'es-ES-ElviraNeural',
  'sr-Latn-RS': 'sr-Latn-RS-SophieNeural',
  'sr-RS': 'sr-RS-SophieNeural',
}

const starterRequests: readonly SpeechRequest[] = [
  { figureId: 'starter-guapea', text: 'Guapea', locale: 'es-ES' },
  { figureId: 'starter-dile-que-no', text: 'Dile que no', locale: 'es-ES' },
  { figureId: 'starter-enchufla', text: 'Enchufla', locale: 'es-ES' },
  { figureId: 'starter-vacilala', text: 'Vacílala', locale: 'es-ES' },
  { figureId: 'starter-exhibela', text: 'Exhibela', locale: 'es-ES' },
  { figureId: 'starter-enchufla-doble', text: 'Enchufla doble', locale: 'es-ES' },
  { figureId: 'starter-solo-echo', text: 'Echo', locale: 'en-US' },
  { figureId: 'starter-solo-son', text: 'Son', locale: 'es-ES' },
  { figureId: 'starter-solo-cumbia', text: 'Cumbia', locale: 'es-ES' },
]

const starterKeys = new Set(starterRequests.map(starterKey))
const localeSet = new Set<string>(allowedLocales)
const requestKeys = new Set(['figureId', 'text', 'locale'])
const figureIdPattern = /^[A-Za-z0-9._:-]{1,128}$/

function starterKey(request: SpeechRequest): string {
  return `${request.figureId}\u0000${request.text}\u0000${request.locale}`
}

export function isStarterRequest(request: SpeechRequest): boolean {
  return starterKeys.has(starterKey(request))
}

export type ParseResult =
  | { ok: true; value: SpeechRequest }
  | { ok: false; error: 'invalid_json' | 'invalid_request' }

export function parseSpeechRequest(value: unknown): ParseResult {
  if (!isRecord(value) || Object.keys(value).some((key) => !requestKeys.has(key))) {
    return { ok: false, error: 'invalid_request' }
  }

  if (
    typeof value.figureId !== 'string' ||
    !figureIdPattern.test(value.figureId) ||
    typeof value.text !== 'string' ||
    typeof value.locale !== 'string' ||
    !localeSet.has(value.locale)
  ) {
    return { ok: false, error: 'invalid_request' }
  }

  const text = value.text.trim().normalize('NFC')
  if (
    text.length === 0 ||
    Array.from(text).length > MAX_TEXT_CHARACTERS ||
    Array.from(text).some((character) => {
      const codePoint = character.codePointAt(0) ?? 0
      return codePoint <= 31 || codePoint === 127
    })
  ) {
    return { ok: false, error: 'invalid_request' }
  }

  return {
    ok: true,
    value: {
      figureId: value.figureId,
      text,
      locale: value.locale as SpeechLocale,
    },
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function escapeSsml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

export function createSsml(request: SpeechRequest): string {
  const voice = voiceForLocale[request.locale]
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${request.locale}"><voice name="${voice}"><prosody rate="${SPEECH_RATE}">${escapeSsml(request.text)}</prosody></voice></speak>`
}

export async function createCachePath(request: SpeechRequest): Promise<string> {
  const voice = voiceForLocale[request.locale]
  const input = [
    SPEECH_CACHE_VERSION,
    request.locale,
    voice,
    SPEECH_RATE,
    AZURE_OUTPUT_FORMAT,
    request.text,
  ].join('\u0000')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${SPEECH_CACHE_VERSION}/${request.locale}/${hash}.mp3`
}
