import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CloudSyncService } from '../../src/auth'
import {
  SalsaDatabase,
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
    await saveFigure({ name: 'Setenta', durationEightCounts: 3 }, guest)
    const preset = await savePreset({ name: 'Short list', figureIds: (await listFigures(guest)).slice(0, 2).map((figure) => figure.id) }, guest)
    await applyPreset(preset.id, guest)
    await savePreferences({ bpm: 200, durationMs: null, rhythmPattern: 'metronome' }, guest)

    const backend = new FakeSupabase()
    const onStatus = vi.fn()
    const sync = new CloudSyncService(
      backend as unknown as SupabaseClient,
      'user-one',
      account,
      onStatus,
    )
    await sync.initialize(guest)

    expect(backend.settings).toMatchObject({ user_id: 'user-one', bpm: 200, duration_ms: null, rhythm_pattern: 'metronome' })
    expect(backend.figures.some((figure) => figure.name === 'Setenta')).toBe(true)
    expect(backend.presets.some((candidate) => candidate.name === 'Short list')).toBe(true)
    expect((await listFigures(account)).some((figure) => figure.name === 'Setenta')).toBe(true)
    expect((await listPresets(account)).some((candidate) => candidate.name === 'Short list')).toBe(true)
    expect(await getSelectionState(account)).toEqual({ activePresetId: preset.id })
    expect(await getPreferences(account)).toEqual({ bpm: 200, durationMs: null, rhythmPattern: 'metronome' })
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
    }
    backend.figures = [
      { id: 'one', name: 'Enchufla', duration_eight_counts: 1, selected: true, frequency: 'normal', sort_order: 0 },
      { id: 'two', name: 'Vacílala', duration_eight_counts: 1, selected: false, frequency: 'normal', sort_order: 1 },
    ]
    backend.presets = [{ id: 'remote-preset', name: 'Remote set', figure_ids: ['one'], sort_order: 0 }]
    const sync = new CloudSyncService(backend as unknown as SupabaseClient, 'user-one', account, vi.fn())
    await sync.initialize(guest)

    expect(await listPresets(account)).toEqual([{ id: 'remote-preset', name: 'Remote set', figureIds: ['one'] }])
    expect(await getSelectionState(account)).toEqual({ activePresetId: 'remote-preset' })

    const localFigures = await listFigures(account)
    await enqueueLibrarySync(localFigures, account)
    await sync.flush()
    expect(backend.figures.map((figure) => figure.id)).toEqual(['one', 'two'])
  })
})

class FakeSupabase {
  settings: Record<string, unknown> | null = null
  figures: Array<Record<string, unknown>> = []
  presets: Array<Record<string, unknown>> = []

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
    return {
      select: () => ({
        eq: () => ({
          order: async () => ({ data: this.presets, error: null }),
        }),
      }),
    }
  }

  async rpc(name: string, args: {
    p_figures: Array<Record<string, unknown>>
    p_presets?: Array<Record<string, unknown>>
    p_active_preset_id?: string | null
  }) {
    this.figures = args.p_figures
    if (name === 'replace_user_practice_data') {
      this.presets = args.p_presets ?? []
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
