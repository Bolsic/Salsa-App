import type { SupabaseClient } from '@supabase/supabase-js'
// @ts-expect-error Node's Blob is used because fake-indexeddb cannot clone jsdom's Blob implementation.
import { Blob as NodeBlob } from 'node:buffer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Figure } from '../../src/core'
import { SalsaDatabase, getSpeechAudio, initializeDatabase } from '../../src/data'
import { SpeechAudioRepository, speechCacheKey } from '../../src/speech'

const databases: SalsaDatabase[] = []

afterEach(async () => {
  for (const db of databases.splice(0)) {
    db.close()
    await db.delete()
  }
})

describe('SpeechAudioRepository', () => {
  it('fetches authenticated prompts once and reuses the local MP3 cache', async () => {
    const db = await createDatabase()
    const invoke = vi.fn(async () => ({
      data: new NodeBlob([Uint8Array.of(1, 2, 3)], { type: 'application/octet-stream' }) as unknown as Blob,
      error: null,
    }))
    const repository = new SpeechAudioRepository(db, clientWith(invoke), 'user-one')
    const signal = new AbortController().signal

    const first = await repository.getPrompt(customFigure, signal)
    const second = await repository.getPrompt(customFigure, signal)

    expect(first).toEqual(expect.objectContaining({ mimeType: 'audio/mpeg' }))
    expect(new Uint8Array(first!.bytes)).toEqual(Uint8Array.of(1, 2, 3))
    expect(second?.key).toBe(first?.key)
    expect(invoke).toHaveBeenCalledOnce()
    expect(invoke).toHaveBeenCalledWith('synthesize-figure', {
      body: { figureId: customFigure.id, text: 'Setenta', locale: 'es-ES' },
    })
    expect(await getSpeechAudio(first!.key, db)).not.toBeNull()
  })

  it('deduplicates concurrent requests for the same voice and text', async () => {
    const db = await createDatabase()
    let resolveRequest: ((result: { data: Blob; error: null }) => void) | null = null
    const invoke = vi.fn(() => new Promise<{ data: Blob; error: null }>((resolve) => { resolveRequest = resolve }))
    const repository = new SpeechAudioRepository(db, clientWith(invoke), 'user-one')
    const signal = new AbortController().signal

    const first = repository.getPrompt(customFigure, signal)
    const second = repository.getPrompt(customFigure, signal)
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledOnce())
    resolveRequest!({ data: new NodeBlob([Uint8Array.of(4)], { type: 'application/octet-stream' }) as unknown as Blob, error: null })

    expect((await first)?.key).toBe((await second)?.key)
  })

  it('returns freshly generated audio when the local cache cannot be written', async () => {
    const db = await createDatabase()
    vi.spyOn(db.speechAudio, 'put').mockRejectedValueOnce(new Error('Storage quota exceeded'))
    const repository = new SpeechAudioRepository(db, clientWith(vi.fn(async () => ({
      data: new NodeBlob([Uint8Array.of(7, 8)], { type: 'application/octet-stream' }) as unknown as Blob,
      error: null,
    }))), 'user-one')

    const result = await repository.getPrompt(customFigure, new AbortController().signal)

    expect(new Uint8Array(result!.bytes)).toEqual(Uint8Array.of(7, 8))
  })

  it('allows guests to synthesize exact starters but not edited or custom figures', async () => {
    const db = await createDatabase()
    const invoke = vi.fn(async () => ({ data: new NodeBlob([Uint8Array.of(1)], { type: 'application/octet-stream' }) as unknown as Blob, error: null }))
    const repository = new SpeechAudioRepository(db, clientWith(invoke), null)
    const signal = new AbortController().signal
    const starter: Figure = {
      id: 'starter-solo-echo',
      name: 'Echo',
      durationEightCounts: 2,
      selected: true,
      frequency: 'normal',
      practiceMode: 'solo',
      spokenText: null,
      speechLocale: 'en-US',
    }

    expect(await repository.getPrompt(starter, signal)).not.toBeNull()
    expect(await repository.getPrompt({ ...starter, spokenText: 'Echo!' }, signal)).toBeNull()
    expect(await repository.getPrompt(customFigure, signal)).toBeNull()
    expect(invoke).toHaveBeenCalledOnce()
  })

  it('does not let a guest custom figure reuse an identical cached starter voice', async () => {
    const db = await createDatabase()
    const invoke = vi.fn(async () => ({
      data: new NodeBlob([Uint8Array.of(1)], { type: 'application/octet-stream' }) as unknown as Blob,
      error: null,
    }))
    const repository = new SpeechAudioRepository(db, clientWith(invoke), null)
    const signal = new AbortController().signal
    const starter: Figure = {
      id: 'starter-guapea',
      name: 'Guapea',
      durationEightCounts: 1,
      selected: true,
      frequency: 'normal',
      practiceMode: 'rueda',
      spokenText: null,
      speechLocale: 'es-ES',
    }

    expect(await repository.getPrompt(starter, signal)).not.toBeNull()
    expect(await repository.getPrompt({ ...starter, id: 'custom-guapea' }, signal)).toBeNull()
    expect(invoke).toHaveBeenCalledOnce()
  })

  it('supports cancellation without caching a later response for the caller', async () => {
    const db = await createDatabase()
    let resolveRequest: ((result: { data: Blob; error: null }) => void) | null = null
    const invoke = vi.fn(() => new Promise<{ data: Blob; error: null }>((resolve) => { resolveRequest = resolve }))
    const repository = new SpeechAudioRepository(db, clientWith(invoke), 'user-one')
    const abort = new AbortController()
    const prompt = repository.getPrompt(customFigure, abort.signal)
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledOnce())
    abort.abort()

    await expect(prompt).rejects.toMatchObject({ name: 'AbortError' })
    resolveRequest!({ data: new NodeBlob([Uint8Array.of(5)], { type: 'application/octet-stream' }) as unknown as Blob, error: null })
  })

  it('rejects empty or incorrectly typed function responses', async () => {
    const db = await createDatabase()
    const wrongType = new SpeechAudioRepository(db, clientWith(vi.fn(async () => ({
      data: new NodeBlob([Uint8Array.of(1)], { type: 'text/plain' }) as unknown as Blob, error: null,
    }))), 'user-one')
    const empty = new SpeechAudioRepository(db, clientWith(vi.fn(async () => ({
      data: new NodeBlob([], { type: 'application/octet-stream' }) as unknown as Blob, error: null,
    }))), 'user-one')

    expect(await wrongType.getPrompt(customFigure, new AbortController().signal)).toBeNull()
    expect(await empty.getPrompt(customFigure, new AbortController().signal)).toBeNull()
    expect(await db.speechAudio.count()).toBe(0)
  })

  it('uses normalized text and all synthesis parameters in stable cache keys', async () => {
    expect(await speechCacheKey('  Dile   que no  ', 'es-ES')).toBe(await speechCacheKey('Dile que no', 'es-ES'))
    expect(await speechCacheKey('Dile que no', 'en-US')).not.toBe(await speechCacheKey('Dile que no', 'es-ES'))
    expect(await speechCacheKey('Dile que sí', 'es-ES')).not.toBe(await speechCacheKey('Dile que no', 'es-ES'))
  })
})

const customFigure: Figure = {
  id: 'custom-setenta',
  name: 'Setenta',
  durationEightCounts: 1,
  selected: true,
  frequency: 'normal',
  practiceMode: 'rueda',
  spokenText: null,
  speechLocale: 'es-ES',
}

function clientWith(invoke: (...args: unknown[]) => Promise<unknown>): SupabaseClient {
  return { functions: { invoke } } as unknown as SupabaseClient
}

async function createDatabase(): Promise<SalsaDatabase> {
  const db = new SalsaDatabase(`speech-${crypto.randomUUID()}`)
  databases.push(db)
  await initializeDatabase(db)
  return db
}
