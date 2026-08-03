import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CloudSyncService } from '../../src/auth'
import {
  SalsaDatabase,
  getPreferences,
  initializeDatabase,
  listFigures,
  saveFigure,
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
    expect((await listFigures(account)).some((figure) => figure.name === 'Setenta')).toBe(true)
    expect(await getPreferences(account)).toEqual({ bpm: 200, durationMs: null, rhythmPattern: 'metronome' })
    expect(onStatus).toHaveBeenLastCalledWith('synced')
  })
})

class FakeSupabase {
  settings: Record<string, unknown> | null = null
  figures: Array<Record<string, unknown>> = []

  from(table: string) {
    if (table === 'account_settings') {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({ data: this.settings, error: null }),
          }),
        }),
        upsert: async (record: Record<string, unknown>) => {
          this.settings = record
          return { error: null }
        },
      }
    }
    return {
      select: () => ({
        eq: () => ({
          order: async () => ({ data: this.figures, error: null }),
        }),
      }),
    }
  }

  async rpc(_name: string, args: { p_figures: Array<Record<string, unknown>> }) {
    this.figures = args.p_figures
    return { error: null }
  }
}

function createDatabase(label: string): SalsaDatabase {
  const db = new SalsaDatabase(`sync-${label}-${crypto.randomUUID()}`)
  databases.push(db)
  return db
}
