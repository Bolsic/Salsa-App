import {
  MAX_AUDIO_BYTES,
  MAX_REQUEST_BYTES,
  createCachePath,
  isStarterRequest,
  parseSpeechRequest,
  type SpeechRequest,
} from './domain.ts'

const allowedOrigins = new Set([
  'https://bolsic.github.io',
  'http://localhost:4173',
  'http://localhost:5173',
  'http://127.0.0.1:4173',
  'http://127.0.0.1:5173',
])

export type SpeechUser = { id: string }

export type HandlerDependencies = {
  authenticate: (token: string) => Promise<SpeechUser | null>
  readCache: (path: string) => Promise<Uint8Array | null>
  writeCache: (path: string, audio: Uint8Array) => Promise<void>
  pruneCache: (path: string) => Promise<void>
  consumeQuota: (userId: string | null, characterCount: number) => Promise<boolean>
  synthesize: (request: SpeechRequest) => Promise<Uint8Array>
}

export class SpeechServiceError extends Error {
  readonly status: 502 | 503 | 504
  readonly code: 'speech_service_error' | 'speech_service_busy' | 'speech_service_timeout'

  constructor(
    status: 502 | 503 | 504,
    code: 'speech_service_error' | 'speech_service_busy' | 'speech_service_timeout',
  ) {
    super(code)
    this.status = status
    this.code = code
  }
}

export function createSpeechHandler(dependencies: HandlerDependencies) {
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get('Origin')
    if (origin !== null && !allowedOrigins.has(origin)) {
      return jsonResponse(403, 'origin_not_allowed', null)
    }

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: responseHeaders(origin) })
    }

    if (request.method !== 'POST') {
      const headers = responseHeaders(origin)
      headers.set('Allow', 'POST, OPTIONS')
      return jsonResponse(405, 'method_not_allowed', origin, headers)
    }

    if (!isJsonContentType(request.headers.get('Content-Type'))) {
      return jsonResponse(415, 'json_required', origin)
    }

    const declaredLength = Number(request.headers.get('Content-Length'))
    if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BYTES) {
      return jsonResponse(413, 'request_too_large', origin)
    }

    let rawBody: string
    try {
      rawBody = await request.text()
    } catch {
      return jsonResponse(400, 'invalid_json', origin)
    }
    if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
      return jsonResponse(413, 'request_too_large', origin)
    }

    let body: unknown
    try {
      body = JSON.parse(rawBody)
    } catch {
      return jsonResponse(400, 'invalid_json', origin)
    }

    const parsed = parseSpeechRequest(body)
    if (!parsed.ok) {
      return jsonResponse(400, parsed.error, origin)
    }

    const authorization = request.headers.get('Authorization')
    let user: SpeechUser | null = null
    if (authorization !== null) {
      const token = readBearerToken(authorization)
      if (token === null) {
        return jsonResponse(401, 'invalid_authorization', origin)
      }
      try {
        user = await dependencies.authenticate(token)
      } catch {
        user = null
      }
    }

    const starter = isStarterRequest(parsed.value)
    if (!starter && user === null) {
      return jsonResponse(401, authorization === null ? 'sign_in_required' : 'invalid_authorization', origin)
    }

    const cachePath = await createCachePath(parsed.value)
    try {
      const cachedAudio = await dependencies.readCache(cachePath)
      if (cachedAudio !== null && isValidAudio(cachedAudio)) {
        return audioResponse(cachedAudio, origin)
      }
    } catch {
      // A cache outage should not make otherwise authorized synthesis unavailable.
    }

    let quotaAvailable = false
    try {
      quotaAvailable = await dependencies.consumeQuota(
        starter ? null : user!.id,
        Array.from(parsed.value.text).length,
      )
    } catch {
      quotaAvailable = false
    }
    if (!quotaAvailable) {
      return jsonResponse(429, 'generation_quota_exceeded', origin)
    }

    let audio: Uint8Array
    try {
      audio = await dependencies.synthesize(parsed.value)
    } catch (error) {
      if (error instanceof SpeechServiceError) {
        return jsonResponse(error.status, error.code, origin)
      }
      return jsonResponse(502, 'speech_service_error', origin)
    }
    if (!isValidAudio(audio)) {
      return jsonResponse(502, 'speech_service_error', origin)
    }

    try {
      await dependencies.writeCache(cachePath, audio)
      await dependencies.pruneCache(cachePath)
    } catch {
      // The generated response is still useful when the private cache is unavailable.
    }

    return audioResponse(audio, origin)
  }
}

function readBearerToken(authorization: string): string | null {
  const match = /^Bearer ([^\s]+)$/i.exec(authorization)
  if (match === null || match[1].length > 4096) {
    return null
  }
  return match[1]
}

function isJsonContentType(contentType: string | null): boolean {
  return contentType?.split(';', 1)[0].trim().toLowerCase() === 'application/json'
}

function isValidAudio(audio: Uint8Array): boolean {
  return audio.byteLength > 0 && audio.byteLength <= MAX_AUDIO_BYTES
}

function responseHeaders(origin: string | null): Headers {
  const headers = new Headers({
    'Access-Control-Allow-Headers': 'authorization, content-type, x-client-info, apikey',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Expose-Headers': 'X-Speech-Audio-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin, Authorization',
    'X-Content-Type-Options': 'nosniff',
  })
  if (origin !== null && allowedOrigins.has(origin)) {
    headers.set('Access-Control-Allow-Origin', origin)
  }
  return headers
}

function jsonResponse(status: number, code: string, origin: string | null, headers = responseHeaders(origin)): Response {
  headers.set('Content-Type', 'application/json; charset=utf-8')
  headers.set('Cache-Control', 'no-store')
  return new Response(JSON.stringify({ error: code }), { status, headers })
}

function audioResponse(audio: Uint8Array, origin: string | null): Response {
  const headers = responseHeaders(origin)
  // Supabase FunctionsClient returns application/octet-stream as a Blob. Other
  // audio media types currently fall through to text decoding and corrupt MP3 bytes.
  headers.set('Content-Type', 'application/octet-stream')
  headers.set('X-Speech-Audio-Type', 'audio/mpeg')
  headers.set('Content-Length', String(audio.byteLength))
  headers.set('Cache-Control', 'private, max-age=31536000, immutable')
  return new Response(new Uint8Array(audio).buffer, { status: 200, headers })
}
