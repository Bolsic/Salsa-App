import {
  AZURE_OUTPUT_FORMAT,
  SPEECH_CACHE_VERSION,
  createCachePath,
  createSsml,
  isStarterRequest,
  parseSpeechRequest,
} from './domain.ts'

function assert(condition: unknown, message = 'Assertion failed'): asserts condition {
  if (!condition) throw new Error(message)
}

function assertEquals<T>(actual: T, expected: T): void {
  if (actual !== expected) throw new Error(`Expected ${String(expected)}, received ${String(actual)}`)
}

Deno.test('recognizes only exact starter figure, text, and locale tuples', () => {
  assert(isStarterRequest({ figureId: 'starter-guapea', text: 'Guapea', locale: 'es-ES' }))
  assert(!isStarterRequest({ figureId: 'starter-guapea', text: 'guapea', locale: 'es-ES' }))
  assert(!isStarterRequest({ figureId: 'starter-guapea', text: 'Guapea', locale: 'en-US' }))
  assert(!isStarterRequest({ figureId: 'custom-guapea', text: 'Guapea', locale: 'es-ES' }))
  assert(isStarterRequest({ figureId: 'starter-solo-echo', text: 'Echo', locale: 'en-US' }))
})

Deno.test('parses, trims, and normalizes a valid request', () => {
  const parsed = parseSpeechRequest({
    figureId: 'starter-vacilala',
    text: '  Vaci\u0301lala  ',
    locale: 'es-ES',
  })
  assert(parsed.ok)
  assertEquals(parsed.value.text, 'Vacílala')
  assert(isStarterRequest(parsed.value))
})

Deno.test('rejects unknown fields, locales, control characters, and long text', () => {
  assert(!parseSpeechRequest({ figureId: 'one', text: 'Hello', locale: 'fr-FR' }).ok)
  assert(!parseSpeechRequest({ figureId: 'one', text: 'Hello\nworld', locale: 'en-US' }).ok)
  assert(!parseSpeechRequest({ figureId: 'one', text: 'a'.repeat(81), locale: 'en-US' }).ok)
  assert(!parseSpeechRequest({ figureId: 'one', text: 'Hello', locale: 'en-US', voice: 'custom' }).ok)
  assert(!parseSpeechRequest({ figureId: '../one', text: 'Hello', locale: 'en-US' }).ok)
})

Deno.test('escapes figure text in server-created SSML and fixes the voice and rate', () => {
  const ssml = createSsml({ figureId: 'one', text: `<&>"'`, locale: 'sr-Latn-RS' })
  assert(ssml.includes('name="sr-Latn-RS-SophieNeural"'))
  assert(ssml.includes('rate="+15%"'))
  assert(ssml.includes('&lt;&amp;&gt;&quot;&apos;'))
  assert(!ssml.includes(`<&>"'`))
})

Deno.test('cache key is deterministic, versioned, and audio-setting-specific', async () => {
  const request = { figureId: 'first', text: 'Guapea', locale: 'es-ES' } as const
  const sameAudioRequest = { ...request, figureId: 'second' }
  const first = await createCachePath(request)
  const second = await createCachePath(sameAudioRequest)
  const different = await createCachePath({ ...request, text: 'Enchufla' })

  assertEquals(first, second)
  assert(first.startsWith(`${SPEECH_CACHE_VERSION}/es-ES/`))
  assert(first.endsWith('.mp3'))
  assert(first !== different)
  assertEquals(AZURE_OUTPUT_FORMAT, 'audio-24khz-48kbitrate-mono-mp3')
})
