import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.112.0'
import {
  AZURE_OUTPUT_FORMAT,
  MAX_AUDIO_BYTES,
  SPEECH_CACHE_BUCKET,
  createSsml,
  type SpeechRequest,
} from './domain.ts'
import { SpeechServiceError, type HandlerDependencies } from './handler.ts'
import { readBoundedBody } from './azure-response.ts'

const AZURE_TIMEOUT_MS = 15_000
const CACHE_RETENTION_MS = 90 * 24 * 60 * 60 * 1_000
const CACHE_DIRECTORY_TARGET = 750
const regionPattern = /^[a-z0-9-]+$/

export function createRuntimeDependencies(): HandlerDependencies {
  const supabaseUrl = requiredEnvironment('SUPABASE_URL')
  const serviceRoleKey = requiredEnvironment('SUPABASE_SERVICE_ROLE_KEY')
  const azureKey = requiredEnvironment('AZURE_SPEECH_KEY')
  const azureRegion = requiredEnvironment('AZURE_SPEECH_REGION').toLowerCase()
  if (!regionPattern.test(azureRegion)) {
    throw new Error('AZURE_SPEECH_REGION is invalid')
  }

  const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  return {
    authenticate: async (token) => authenticate(serviceClient, token),
    readCache: async (path) => readCache(serviceClient, path),
    writeCache: async (path, audio) => writeCache(serviceClient, path, audio),
    pruneCache: async (path) => pruneCache(serviceClient, path),
    consumeQuota: async (userId, characterCount) => consumeQuota(serviceClient, userId, characterCount),
    synthesize: async (request) => synthesizeWithAzure(request, azureRegion, azureKey),
  }
}

async function authenticate(client: SupabaseClient, token: string): Promise<{ id: string } | null> {
  const { data, error } = await client.auth.getUser(token)
  if (error !== null || data.user === null) {
    return null
  }
  return { id: data.user.id }
}

async function readCache(client: SupabaseClient, path: string): Promise<Uint8Array | null> {
  const { data, error } = await client.storage.from(SPEECH_CACHE_BUCKET).download(path)
  if (error !== null || data === null) {
    return null
  }
  if (data.size === 0 || data.size > MAX_AUDIO_BYTES) {
    return null
  }
  return new Uint8Array(await data.arrayBuffer())
}

async function writeCache(client: SupabaseClient, path: string, audio: Uint8Array): Promise<void> {
  const { error } = await client.storage.from(SPEECH_CACHE_BUCKET).upload(path, audio, {
    cacheControl: '31536000',
    contentType: 'audio/mpeg',
    upsert: false,
  })
  if (error !== null && !isAlreadyStored(error)) {
    throw new Error('Speech cache upload failed')
  }
}

async function pruneCache(client: SupabaseClient, path: string): Promise<void> {
  const slash = path.lastIndexOf('/')
  const directory = path.slice(0, slash)
  const { data, error } = await client.storage.from(SPEECH_CACHE_BUCKET).list(directory, {
    limit: 1_000,
    offset: 0,
    sortBy: { column: 'created_at', order: 'asc' },
  })
  if (error !== null || data === null) return

  const expiry = Date.now() - CACHE_RETENTION_MS
  const excess = Math.max(0, data.length - CACHE_DIRECTORY_TARGET)
  const removable = data.filter((entry, index) => {
    const createdAt = Date.parse(entry.created_at ?? '')
    return index < excess || (Number.isFinite(createdAt) && createdAt < expiry)
  })
  if (removable.length === 0) return
  await client.storage.from(SPEECH_CACHE_BUCKET).remove(
    removable.map((entry) => `${directory}/${entry.name}`),
  )
}

function isAlreadyStored(error: { message?: string; statusCode?: string | number }): boolean {
  return error.statusCode === 409 || error.statusCode === '409' || error.message?.includes('already exists') === true
}

async function consumeQuota(
  client: SupabaseClient,
  userId: string | null,
  characterCount: number,
): Promise<boolean> {
  const { data, error } = await client.rpc('consume_speech_generation_quota', {
    p_user_id: userId,
    p_character_count: characterCount,
  })
  return error === null && data === true
}

async function synthesizeWithAzure(
  request: SpeechRequest,
  azureRegion: string,
  azureKey: string,
): Promise<Uint8Array> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), AZURE_TIMEOUT_MS)
  try {
    const response = await fetch(`https://${azureRegion}.tts.speech.microsoft.com/cognitiveservices/v1`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/ssml+xml',
        'Ocp-Apim-Subscription-Key': azureKey,
        'User-Agent': 'salsa-practice-caller',
        'X-Microsoft-OutputFormat': AZURE_OUTPUT_FORMAT,
      },
      body: createSsml(request),
      signal: controller.signal,
    })

    if (response.status === 429) {
      await response.body?.cancel()
      throw new SpeechServiceError(503, 'speech_service_busy')
    }
    if (!response.ok) {
      await response.body?.cancel()
      throw new SpeechServiceError(502, 'speech_service_error')
    }
    if (!response.headers.get('Content-Type')?.toLowerCase().startsWith('audio/')) {
      await response.body?.cancel()
      throw new SpeechServiceError(502, 'speech_service_error')
    }

    const audio = await readBoundedBody(response, MAX_AUDIO_BYTES)
    if (audio.byteLength === 0) {
      throw new SpeechServiceError(502, 'speech_service_error')
    }
    return audio
  } catch (error) {
    if (error instanceof SpeechServiceError) {
      throw error
    }
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new SpeechServiceError(504, 'speech_service_timeout')
    }
    throw new SpeechServiceError(502, 'speech_service_error')
  } finally {
    clearTimeout(timeout)
  }
}

function requiredEnvironment(name: string): string {
  const value = Deno.env.get(name)?.trim()
  if (!value) {
    throw new Error(`${name} is required`)
  }
  return value
}
