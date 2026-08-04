import { describe, expect, it, vi } from 'vitest'
import { readBoundedBody } from '../../supabase/functions/synthesize-figure/azure-response.ts'
import {
  createSsml,
  isStarterRequest,
  parseSpeechRequest,
  type SpeechRequest,
} from '../../supabase/functions/synthesize-figure/domain.ts'
import {
  createSpeechHandler,
  type HandlerDependencies,
} from '../../supabase/functions/synthesize-figure/handler.ts'

const starter: SpeechRequest = { figureId: 'starter-enchufla', text: 'Enchufla', locale: 'es-ES' }
const custom: SpeechRequest = { figureId: 'custom-one', text: 'My figure', locale: 'en-US' }
const audio = new Uint8Array([0x49, 0x44, 0x33, 0x04])

describe('synthesize-figure Edge Function contract', () => {
  it('accepts only exact guest starters and escapes server-created SSML', () => {
    expect(isStarterRequest(starter)).toBe(true)
    expect(isStarterRequest({ ...starter, text: 'Different' })).toBe(false)
    expect(parseSpeechRequest({ ...starter, voice: 'attacker-choice' }).ok).toBe(false)
    const ssml = createSsml({ ...custom, text: `<&>"'` })
    expect(ssml).toContain('name="en-US-AvaNeural"')
    expect(ssml).toContain('&lt;&amp;&gt;&quot;&apos;')
    expect(ssml).not.toContain(`<&>"'`)
  })

  it('allows guest starters but rejects guest custom generation before cache or Azure', async () => {
    const fixture = dependencies()
    const handler = createSpeechHandler(fixture)

    const starterResponse = await handler(request(starter))
    const customResponse = await handler(request(custom))

    expect(starterResponse.status).toBe(200)
    expect(starterResponse.headers.get('Content-Type')).toBe('application/octet-stream')
    expect(starterResponse.headers.get('X-Speech-Audio-Type')).toBe('audio/mpeg')
    expect(customResponse.status).toBe(401)
    expect(fixture.synthesize).toHaveBeenCalledTimes(1)
    expect(fixture.consumeQuota).toHaveBeenCalledWith(null, starter.text.length)
  })

  it('requires quota for an authenticated custom cache miss', async () => {
    const allowed = dependencies()
    const response = await createSpeechHandler(allowed)(request(custom, 'valid-token'))
    expect(response.status).toBe(200)
    expect(allowed.authenticate).toHaveBeenCalledWith('valid-token')
    expect(allowed.consumeQuota).toHaveBeenCalledWith('user-one', custom.text.length)

    const denied = dependencies({ consumeQuota: vi.fn(async () => false) })
    const deniedResponse = await createSpeechHandler(denied)(request(custom, 'valid-token'))
    expect(deniedResponse.status).toBe(429)
    expect(denied.synthesize).not.toHaveBeenCalled()
  })

  it('rejects disallowed browser origins without invoking dependencies', async () => {
    const fixture = dependencies()
    const response = await createSpeechHandler(fixture)(request(starter, null, 'https://evil.example'))
    expect(response.status).toBe(403)
    expect(fixture.readCache).not.toHaveBeenCalled()
    expect(fixture.synthesize).not.toHaveBeenCalled()
  })

  it('bounds streamed Azure responses even without a content-length header', async () => {
    const accepted = new Response(new Uint8Array([1, 2, 3, 4]), {
      headers: { 'Content-Type': 'audio/mpeg' },
    })
    expect([...await readBoundedBody(accepted, 4)]).toEqual([1, 2, 3, 4])

    const declaredTooLarge = new Response(new Uint8Array([1]), {
      headers: { 'Content-Length': '5', 'Content-Type': 'audio/mpeg' },
    })
    await expect(readBoundedBody(declaredTooLarge, 4)).rejects.toThrow('too large')

    const streamedTooLarge = new Response(new Uint8Array([1, 2, 3, 4, 5]), {
      headers: { 'Content-Type': 'audio/mpeg' },
    })
    await expect(readBoundedBody(streamedTooLarge, 4)).rejects.toThrow('too large')
  })
})

function dependencies(overrides: Partial<HandlerDependencies> = {}) {
  return {
    authenticate: vi.fn(async () => ({ id: 'user-one' })),
    readCache: vi.fn(async () => null),
    writeCache: vi.fn(async () => undefined),
    pruneCache: vi.fn(async () => undefined),
    consumeQuota: vi.fn(async () => true),
    synthesize: vi.fn(async () => audio),
    ...overrides,
  } satisfies HandlerDependencies
}

function request(body: unknown, token: string | null = null, origin = 'https://bolsic.github.io'): Request {
  const headers = new Headers({ 'Content-Type': 'application/json', Origin: origin })
  if (token) headers.set('Authorization', `Bearer ${token}`)
  return new Request('http://localhost/functions/v1/synthesize-figure', {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}
