import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CloudSyncService } from '../../src/auth'
import {
  SalsaDatabase,
  SOLO_STARTER_FIGURES,
  getPracticeData,
  getPracticeMode,
  getPreferences,
  getSelectionState,
  initializeDatabase,
  listFigures,
  listPresets,
  applyPreset,
  enqueueLibrarySync,
  saveFigure,
  savePreset,
  savePreferences,
  savePracticeMode,
} from '../../src/data'

const databases: SalsaDatabase[] = []

afterEach(async () => {
  for (const db of databases.splice(0)) {
    db.close()
    await db.delete()
  }
})

describe('CloudSyncService', () => {
  it('bootstraps a new account from guest figures and settings', async () => {
    const guest = createDatabase('guest')
    const account = createDatabase('account')
    await initializeDatabase(guest)
    await initializeDatabase(account)
    await saveFigure({ name: 'Setenta', durationEightCounts: 3 }, 'rueda', guest)
    const preset = await savePreset({ name: 'Short list', figureIds: (await listFigures('rueda', guest)).slice(0, 2).map((figure) => figure.id) }, 'rueda', guest)
    await applyPreset(preset.id, 'rueda', guest)
    const soloPreset = await savePreset({ name: 'Solo short list', figureIds: [SOLO_STARTER_FIGURES[0].id] }, 'solo', guest)
    await applyPreset(soloPreset.id, 'solo', guest)
    await savePreferences({ bpm: 200, durationMs: null, rhythmPattern: 'metronome', spokenCallsEnabled: false }, guest)
    await savePracticeMode('solo', guest)

    const backend = new FakeSupabase()
    const onStatus = vi.fn()
    const sync = new CloudSyncService(
      backend as unknown as SupabaseClient,
      'user-one',
      account,
      onStatus,
    )
    await sync.initialize(guest)

    expect(backend.settings).toMatchObject({ user_id: 'user-one', bpm: 200, duration_ms: null, rhythm_pattern: 'metronome', spoken_calls_enabled: false })
    expect(backend.figures.some((figure) => figure.name === 'Setenta')).toBe(true)
    expect(backend.soloFigures.map((figure) => figure.name)).toEqual(['Echo', 'Son', 'Cumbia'])
    expect(backend.presets.some((candidate) => candidate.name === 'Short list')).toBe(true)
    expect((await listFigures('rueda', account)).some((figure) => figure.name === 'Setenta')).toBe(true)
    expect((await listPresets('rueda', account)).some((candidate) => candidate.name === 'Short list')).toBe(true)
    expect((await listPresets('solo', account)).some((candidate) => candidate.name === 'Solo short list')).toBe(true)
    expect(await getSelectionState('rueda', account)).toEqual({ activePresetId: preset.id })
    expect(await getSelectionState('solo', account)).toEqual({ activePresetId: soloPreset.id })
    expect(await getPracticeMode(account)).toBe('solo')
    expect(await getPreferences(account)).toEqual({ bpm: 200, durationMs: null, rhythmPattern: 'metronome', spokenCallsEnabled: false })
    expect(onStatus).toHaveBeenLastCalledWith('synced')
  })

  it('loads remote presets and retains compatibility with legacy library operations', async () => {
    const guest = createDatabase('remote-guest')
    const account = createDatabase('remote-account')
    await initializeDatabase(guest)
    await initializeDatabase(account)
    const backend = new FakeSupabase()
    backend.settings = {
      bpm: 190,
      duration_ms: 600_000,
      rhythm_pattern: 'salsa-two-three',
      active_preset_id: 'remote-preset',
      active_solo_preset_id: 'remote-solo-preset',
      active_practice_mode: 'solo',
      spoken_calls_enabled: true,
    }
    backend.figures = [
      { id: 'one', name: 'Enchufla', duration_eight_counts: 1, selected: true, frequency: 'normal', sort_order: 0 },
      { id: 'two', name: 'Vacílala', duration_eight_counts: 1, selected: false, frequency: 'normal', sort_order: 1 },
    ]
    backend.presets = [{ id: 'remote-preset', name: 'Remote set', figure_ids: ['one'], sort_order: 0 }]
    backend.soloFigures = [
      { id: 'solo-one', name: 'Echo', duration_eight_counts: 2, selected: true, frequency: 'normal', sort_order: 0 },
    ]
    backend.soloPresets = [{ id: 'remote-solo-preset', name: 'Remote solo set', figure_ids: ['solo-one'], sort_order: 0 }]
    backend.speech = [
      { practice_mode: 'rueda', figure_id: 'one', spoken_text: 'Enchúfla', speech_locale: 'es-ES' },
      { practice_mode: 'solo', figure_id: 'solo-one', spoken_text: 'Одјек', speech_locale: 'sr-RS' },
    ]
    const sync = new CloudSyncService(backend as unknown as SupabaseClient, 'user-one', account, vi.fn())
    await sync.initialize(guest)

    expect(await listPresets('rueda', account)).toEqual([{ id: 'remote-preset', name: 'Remote set', figureIds: ['one'], practiceMode: 'rueda' }])
    expect(await listPresets('solo', account)).toEqual([{ id: 'remote-solo-preset', name: 'Remote solo set', figureIds: ['solo-one'], practiceMode: 'solo' }])
    expect(await getSelectionState('rueda', account)).toEqual({ activePresetId: 'remote-preset' })
    expect(await getSelectionState('solo', account)).toEqual({ activePresetId: 'remote-solo-preset' })
    expect(await getPracticeMode(account)).toBe('solo')
    expect((await listFigures('rueda', account))[0]).toMatchObject({ spokenText: 'Enchúfla', speechLocale: 'es-ES' })
    expect((await listFigures('solo', account))[0]).toMatchObject({ spokenText: 'Одјек', speechLocale: 'sr-RS' })

    const localFigures = await listFigures('rueda', account)
    await enqueueLibrarySync(localFigures, account)
    await sync.flush()
    expect(backend.figures.map((figure) => figure.id)).toEqual(['one', 'two'])
    expect(backend.soloFigures.map((figure) => figure.id)).toEqual(['solo-one'])
  })

  it('pushes a single snapshot containing isolated Rueda and Solo libraries', async () => {
    const guest = createDatabase('snapshot-guest')
    const account = createDatabase('snapshot-account')
    await initializeDatabase(guest)
    await initializeDatabase(account)
    const backend = new FakeSupabase()
    const sync = new CloudSyncService(backend as unknown as SupabaseClient, 'user-one', account, vi.fn())
    await sync.initialize(guest)

    const snapshot = await getPracticeData(account)
    await sync.queuePracticeData(snapshot)

    expect(backend.lastRpc).toBe('replace_user_practice_modes_v2')
    expect(backend.figures.every((figure) => figure.name !== 'Echo')).toBe(true)
    expect(backend.soloFigures.map((figure) => figure.name)).toEqual(['Echo', 'Son', 'Cumbia'])
    expect(backend.speech).toHaveLength(9)
    expect(backend.speech).toContainEqual(expect.objectContaining({
      practice_mode: 'solo', figure_id: 'starter-solo-echo', spoken_text: null, speech_locale: 'en-US',
    }))
  })
})

class FakeSupabase {
  settings: Record<string, unknown> | null = null
  figures: Array<Record<string, unknown>> = []
  presets: Array<Record<string, unknown>> = []
  soloFigures: Array<Record<string, unknown>> = []
  soloPresets: Array<Record<string, unknown>> = []
  speech: Array<Record<string, unknown>> = []
  lastRpc: string | null = null

  from(table: string) {
    if (table === 'account_settings') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: this.settings, error: null }),
          }),
        }),
        upsert: async (record: Record<string, unknown>) => {
          this.settings = { ...(this.settings ?? {}), ...record }
          return { error: null }
        },
      }
    }
    if (table === 'user_figures') return {
      select: () => ({
        eq: () => ({
          order: async () => ({ data: this.figures, error: null }),
        }),
      }),
    }
    if (table === 'user_figure_presets') return {
      select: () => ({
        eq: () => ({
          order: async () => ({ data: this.presets, error: null }),
        }),
      }),
    }
    if (table === 'user_solo_figures') return {
      select: () => ({
        eq: () => ({
          order: async () => ({ data: this.soloFigures, error: null }),
        }),
      }),
    }
    if (table === 'user_figure_speech') return {
      select: () => ({
        eq: async () => ({ data: this.speech, error: null }),
      }),
    }
    return {
      select: () => ({
        eq: () => ({
          order: async () => ({ data: this.soloPresets, error: null }),
        }),
      }),
    }
  }

  async rpc(name: string, args: Record<string, unknown>) {
    this.lastRpc = name
    if (name === 'replace_user_practice_modes_v2') {
      this.figures = args.p_rueda_figures as Array<Record<string, unknown>>
      this.presets = args.p_rueda_presets as Array<Record<string, unknown>>
      this.soloFigures = args.p_solo_figures as Array<Record<string, unknown>>
      this.soloPresets = args.p_solo_presets as Array<Record<string, unknown>>
      this.speech = args.p_speech as Array<Record<string, unknown>>
      this.settings = {
        ...(this.settings ?? {}),
        user_id: 'user-one',
        active_preset_id: args.p_rueda_active_preset_id ?? null,
        active_solo_preset_id: args.p_solo_active_preset_id ?? null,
      }
      return { error: null }
    }
    this.figures = args.p_figures as Array<Record<string, unknown>>
    if (name === 'replace_user_practice_data') {
      this.presets = (args.p_presets as Array<Record<string, unknown>> | undefined) ?? []
      this.settings = { ...(this.settings ?? {}), user_id: 'user-one', active_preset_id: args.p_active_preset_id ?? null }
    }
    return { error: null }
  }
}

function createDatabase(label: string): SalsaDatabase {
  const db = new SalsaDatabase(`sync-${label}-${crypto.randomUUID()}`)
  databases.push(db)
  return db
}
