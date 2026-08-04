import { createSpeechHandler, SpeechServiceError, type HandlerDependencies } from './handler.ts'

const starterBody = {
  figureId: 'starter-enchufla',
  text: 'Enchufla',
  locale: 'es-ES',
}
const customBody = {
  figureId: 'custom-one',
  text: 'My figure',
  locale: 'en-US',
}
const audio = new Uint8Array([0x49, 0x44, 0x33, 0x04])

function assert(condition: unknown, message = 'Assertion failed'): asserts condition {
  if (!condition) throw new Error(message)
}

function assertEquals<T>(actual: T, expected: T): void {
  if (actual !== expected) throw new Error(`Expected ${String(expected)}, received ${String(actual)}`)
}

type Calls = {
  authenticated: number
  cacheReads: number
  cacheWrites: number
  cachePrunes: number
  quota: number
  syntheses: number
}

function dependencies(overrides: Partial<HandlerDependencies> = {}): { dependencies: HandlerDependencies; calls: Calls } {
  const calls: Calls = { authenticated: 0, cacheReads: 0, cacheWrites: 0, cachePrunes: 0, quota: 0, syntheses: 0 }
  return {
    calls,
    dependencies: {
      authenticate: async () => {
        calls.authenticated += 1
        return { id: 'user-one' }
      },
      readCache: async () => {
        calls.cacheReads += 1
        return null
      },
      writeCache: async () => {
        calls.cacheWrites += 1
      },
      pruneCache: async () => {
        calls.cachePrunes += 1
      },
      consumeQuota: async () => {
        calls.quota += 1
        return true
      },
      synthesize: async () => {
        calls.syntheses += 1
        return audio
      },
      ...overrides,
    },
  }
}

function request(body: unknown, options: { token?: string; origin?: string; method?: string } = {}): Request {
  const headers = new Headers({ 'Content-Type': 'application/json' })
  if (options.token !== undefined) headers.set('Authorization', `Bearer ${options.token}`)
  if (options.origin !== undefined) headers.set('Origin', options.origin)
  return new Request('http://localhost/functions/v1/synthesize-figure', {
    method: options.method ?? 'POST',
    headers,
    body: options.method === 'OPTIONS' ? undefined : JSON.stringify(body),
  })
}

async function responseCode(response: Response): Promise<string> {
  const body = await response.json() as { error: string }
  return body.error
}

Deno.test('guest can synthesize an exact starter within the service quota', async () => {
  const fixture = dependencies()
  const response = await createSpeechHandler(fixture.dependencies)(request(starterBody))

  assertEquals(response.status, 200)
  assertEquals(response.headers.get('Content-Type'), 'application/octet-stream')
  assertEquals(response.headers.get('X-Speech-Audio-Type'), 'audio/mpeg')
  assertEquals(fixture.calls.authenticated, 0)
  assertEquals(fixture.calls.quota, 1)
  assertEquals(fixture.calls.syntheses, 1)
  assertEquals(fixture.calls.cacheWrites, 1)
})

Deno.test('guest cannot request custom speech or alter a starter tuple', async () => {
  const fixture = dependencies()
  const customResponse = await createSpeechHandler(fixture.dependencies)(request(customBody))
  const alteredResponse = await createSpeechHandler(fixture.dependencies)(
    request({ ...starterBody, text: 'Different words' }),
  )

  assertEquals(customResponse.status, 401)
  assertEquals(await responseCode(customResponse), 'sign_in_required')
  assertEquals(alteredResponse.status, 401)
  assertEquals(fixture.calls.cacheReads, 0)
  assertEquals(fixture.calls.syntheses, 0)
})

Deno.test('invalid bearer token is downgraded to guest access only for an exact starter', async () => {
  const fixture = dependencies({ authenticate: async () => null })
  const starterResponse = await createSpeechHandler(fixture.dependencies)(request(starterBody, { token: 'bad-token' }))
  const customResponse = await createSpeechHandler(fixture.dependencies)(request(customBody, { token: 'bad-token' }))

  assertEquals(starterResponse.status, 200)
  assertEquals(customResponse.status, 401)
  assertEquals(await responseCode(customResponse), 'invalid_authorization')
})

Deno.test('authenticated custom cache hit does not consume quota or call Azure', async () => {
  const fixture = dependencies({ readCache: async () => audio })
  const response = await createSpeechHandler(fixture.dependencies)(request(customBody, { token: 'valid-token' }))

  assertEquals(response.status, 200)
  assertEquals(fixture.calls.quota, 0)
  assertEquals(fixture.calls.syntheses, 0)
})

Deno.test('authenticated custom cache miss consumes quota before Azure', async () => {
  const sequence: string[] = []
  const fixture = dependencies({
    readCache: async () => {
      sequence.push('cache')
      return null
    },
    consumeQuota: async () => {
      sequence.push('quota')
      return true
    },
    synthesize: async () => {
      sequence.push('azure')
      return audio
    },
  })
  const response = await createSpeechHandler(fixture.dependencies)(request(customBody, { token: 'valid-token' }))

  assertEquals(response.status, 200)
  assertEquals(sequence.join(','), 'cache,quota,azure')
})

Deno.test('quota denial returns 429 without calling Azure', async () => {
  const fixture = dependencies({ consumeQuota: async () => false })
  const response = await createSpeechHandler(fixture.dependencies)(request(customBody, { token: 'valid-token' }))

  assertEquals(response.status, 429)
  assertEquals(await responseCode(response), 'generation_quota_exceeded')
  assertEquals(fixture.calls.syntheses, 0)
})

Deno.test('Azure busy response is generic and does not expose request text', async () => {
  const fixture = dependencies({
    synthesize: async () => {
      throw new SpeechServiceError(503, 'speech_service_busy')
    },
  })
  const response = await createSpeechHandler(fixture.dependencies)(request(starterBody))
  const responseText = await response.text()

  assertEquals(response.status, 503)
  assert(responseText.includes('speech_service_busy'))
  assert(!responseText.includes(starterBody.text))
})

Deno.test('rejects disallowed browser origins and reflects only allowlisted origins', async () => {
  const fixture = dependencies()
  const rejected = await createSpeechHandler(fixture.dependencies)(
    request(starterBody, { origin: 'https://evil.example' }),
  )
  const allowed = await createSpeechHandler(fixture.dependencies)(
    request(starterBody, { origin: 'https://bolsic.github.io' }),
  )

  assertEquals(rejected.status, 403)
  assertEquals(rejected.headers.get('Access-Control-Allow-Origin'), null)
  assertEquals(allowed.status, 200)
  assertEquals(allowed.headers.get('Access-Control-Allow-Origin'), 'https://bolsic.github.io')
})

Deno.test('handles allowlisted CORS preflight without invoking dependencies', async () => {
  const fixture = dependencies()
  const response = await createSpeechHandler(fixture.dependencies)(
    request(null, { method: 'OPTIONS', origin: 'http://localhost:5173' }),
  )

  assertEquals(response.status, 204)
  assertEquals(response.headers.get('Access-Control-Allow-Origin'), 'http://localhost:5173')
  assertEquals(fixture.calls.cacheReads, 0)
  assertEquals(fixture.calls.syntheses, 0)
})
