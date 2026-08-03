import type { SupabaseClient } from '@supabase/supabase-js'
import type { Figure, FrequencyLevel, RhythmPattern } from '../core'
import {
  deleteSyncOperation,
  enqueueLibrarySync,
  enqueueSettingsSync,
  getPreferences,
  listFigures,
  listSyncOperations,
  replaceFigureLibrary,
  savePreferences,
  type SalsaDatabase,
  type SessionPreferences,
  type SyncOperation,
} from '../data'

export type SyncStatus = 'idle' | 'syncing' | 'synced' | 'offline' | 'error'

interface RemoteFigure {
  id: string
  name: string
  duration_eight_counts: number
  selected: boolean
  frequency: string
  sort_order: number
}

interface RemoteSettings {
  bpm: number
  duration_ms: number | null
  rhythm_pattern: string
}

export class CloudSyncService {
  private flushing: Promise<void> | null = null
  private guestDatabase: SalsaDatabase | null = null

  constructor(
    private readonly client: SupabaseClient,
    private readonly userId: string,
    private readonly accountDatabase: SalsaDatabase,
    private readonly onStatus: (status: SyncStatus, message?: string) => void,
  ) {}

  async initialize(guestDatabase: SalsaDatabase): Promise<void> {
    this.guestDatabase = guestDatabase
    if (!navigator.onLine) {
      this.onStatus('offline')
      return
    }
    this.onStatus('syncing')
    try {
      await this.flush()
      const [settingsResult, figuresResult] = await Promise.all([
        this.client.from('account_settings').select('bpm,duration_ms,rhythm_pattern').eq('user_id', this.userId).maybeSingle(),
        this.client.from('user_figures').select('id,name,duration_eight_counts,selected,frequency,sort_order').eq('user_id', this.userId).order('sort_order'),
      ])
      if (settingsResult.error) throw settingsResult.error
      if (figuresResult.error) throw figuresResult.error

      if (settingsResult.data) {
        const figures = ((figuresResult.data ?? []) as RemoteFigure[]).map(fromRemoteFigure)
        await replaceFigureLibrary(figures, this.accountDatabase)
        await savePreferences(fromRemoteSettings(settingsResult.data as RemoteSettings), this.accountDatabase)
      } else {
        const [guestFigures, guestPreferences] = await Promise.all([
          listFigures(guestDatabase),
          getPreferences(guestDatabase),
        ])
        await replaceFigureLibrary(guestFigures, this.accountDatabase)
        await savePreferences(guestPreferences, this.accountDatabase)
        await enqueueLibrarySync(guestFigures, this.accountDatabase)
        await enqueueSettingsSync(guestPreferences, this.accountDatabase)
        await this.flush()
      }
      this.onStatus('synced')
    } catch (error) {
      this.onStatus(navigator.onLine ? 'error' : 'offline', errorMessage(error))
      throw error
    }
  }

  async queueLibrary(figures: readonly Figure[]): Promise<void> {
    await enqueueLibrarySync(figures, this.accountDatabase)
    await this.flushWhenOnline()
  }

  async queueSettings(preferences: SessionPreferences): Promise<void> {
    await enqueueSettingsSync(preferences, this.accountDatabase)
    await this.flushWhenOnline()
  }

  async refreshFromCloud(): Promise<void> {
    await this.initialize(this.guestDatabase ?? this.accountDatabase)
  }

  async flush(): Promise<void> {
    if (this.flushing) {
      await this.flushing
      if ((await listSyncOperations(this.accountDatabase)).length > 0) await this.flush()
      return
    }
    const current = this.performFlush()
    this.flushing = current
    try {
      await current
    } finally {
      if (this.flushing === current) this.flushing = null
    }
    if ((await listSyncOperations(this.accountDatabase)).length > 0) await this.flush()
  }

  private async flushWhenOnline(): Promise<void> {
    if (!navigator.onLine) {
      this.onStatus('offline')
      return
    }
    this.onStatus('syncing')
    try {
      await this.flush()
      this.onStatus('synced')
    } catch (error) {
      this.onStatus(navigator.onLine ? 'error' : 'offline', errorMessage(error))
    }
  }

  private async performFlush(): Promise<void> {
    const operations = await listSyncOperations(this.accountDatabase)
    for (const operation of operations) {
      await this.pushOperation(operation)
      await deleteSyncOperation(operation.id, this.accountDatabase)
    }
  }

  private async pushOperation(operation: SyncOperation): Promise<void> {
    if (operation.type === 'library-replace') {
      const { error } = await this.client.rpc('replace_user_figures', {
        p_figures: operation.payload.map((figure, sortOrder) => toRemoteFigure(figure, sortOrder)),
      })
      if (error) throw error
      return
    }
    const preferences = operation.payload
    const { error } = await this.client.from('account_settings').upsert({
      user_id: this.userId,
      bpm: preferences.bpm,
      duration_ms: preferences.durationMs,
      rhythm_pattern: preferences.rhythmPattern,
    }, { onConflict: 'user_id' })
    if (error) throw error
  }
}

function toRemoteFigure(figure: Figure, sortOrder: number) {
  return {
    id: figure.id,
    name: figure.name,
    duration_eight_counts: figure.durationEightCounts,
    selected: figure.selected,
    frequency: figure.frequency,
    sort_order: sortOrder,
  }
}

function fromRemoteFigure(record: RemoteFigure): Figure {
  return {
    id: record.id,
    name: record.name,
    durationEightCounts: Math.min(16, Math.max(1, Math.round(record.duration_eight_counts))),
    selected: record.selected,
    frequency: validFrequency(record.frequency),
  }
}

function fromRemoteSettings(record: RemoteSettings): SessionPreferences {
  return {
    bpm: Math.min(240, Math.max(80, Math.round(record.bpm))),
    durationMs: record.duration_ms === null ? null : Math.max(1, Math.round(record.duration_ms)),
    rhythmPattern: validRhythm(record.rhythm_pattern),
  }
}

function validFrequency(value: string): FrequencyLevel {
  return value === 'rare' || value === 'frequent' ? value : 'normal'
}

function validRhythm(value: string): RhythmPattern {
  if (value === 'metronome' || value === 'salsa-two-three') return value
  return 'salsa-three-two'
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Account data could not be synchronized.'
}
