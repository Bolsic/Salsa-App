import type { SupabaseClient } from '@supabase/supabase-js'
import type { Figure, FigurePreset, FrequencyLevel, PracticeMode, RhythmPattern, SpeechLocale } from '../core'
import { SPEECH_LOCALES } from '../core'
import {
  deleteSyncOperation,
  enqueuePracticeDataSync,
  enqueuePracticeModeSync,
  enqueueSettingsSync,
  getPracticeData,
  getPracticeMode,
  getPreferences,
  listSyncOperations,
  replacePracticeData,
  savePracticeMode,
  savePreferences,
  type PracticeDataSnapshot,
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
  active_preset_id: string | null
  active_solo_preset_id: string | null
  active_practice_mode: string
  spoken_calls_enabled: boolean
}

interface RemotePreset {
  id: string
  name: string
  figure_ids: string[]
  sort_order: number
}

interface RemoteFigureSpeech {
  practice_mode: string
  figure_id: string
  spoken_text: string | null
  speech_locale: string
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
      const [settingsResult, figuresResult, presetsResult, soloFiguresResult, soloPresetsResult, speechResult] = await Promise.all([
        this.client.from('account_settings').select('bpm,duration_ms,rhythm_pattern,active_preset_id,active_solo_preset_id,active_practice_mode,spoken_calls_enabled').eq('user_id', this.userId).maybeSingle(),
        this.client.from('user_figures').select('id,name,duration_eight_counts,selected,frequency,sort_order').eq('user_id', this.userId).order('sort_order'),
        this.client.from('user_figure_presets').select('id,name,figure_ids,sort_order').eq('user_id', this.userId).order('sort_order'),
        this.client.from('user_solo_figures').select('id,name,duration_eight_counts,selected,frequency,sort_order').eq('user_id', this.userId).order('sort_order'),
        this.client.from('user_solo_figure_presets').select('id,name,figure_ids,sort_order').eq('user_id', this.userId).order('sort_order'),
        this.client.from('user_figure_speech').select('practice_mode,figure_id,spoken_text,speech_locale').eq('user_id', this.userId),
      ])
      if (settingsResult.error) throw settingsResult.error
      if (figuresResult.error) throw figuresResult.error
      if (presetsResult.error) throw presetsResult.error
      if (soloFiguresResult.error) throw soloFiguresResult.error
      if (soloPresetsResult.error) throw soloPresetsResult.error
      if (speechResult.error) throw speechResult.error

      if (settingsResult.data) {
        const settings = settingsResult.data as RemoteSettings
        const speech = speechMap((speechResult.data ?? []) as RemoteFigureSpeech[])
        await replacePracticeData({
          rueda: {
            figures: ((figuresResult.data ?? []) as RemoteFigure[]).map((record) => fromRemoteFigure(record, 'rueda', speech)),
            presets: ((presetsResult.data ?? []) as RemotePreset[]).map((record) => fromRemotePreset(record, 'rueda')),
            selection: { activePresetId: settings.active_preset_id },
          },
          solo: {
            figures: ((soloFiguresResult.data ?? []) as RemoteFigure[]).map((record) => fromRemoteFigure(record, 'solo', speech)),
            presets: ((soloPresetsResult.data ?? []) as RemotePreset[]).map((record) => fromRemotePreset(record, 'solo')),
            selection: { activePresetId: settings.active_solo_preset_id },
          },
        }, this.accountDatabase)
        await savePreferences(fromRemoteSettings(settings), this.accountDatabase)
        await savePracticeMode(validPracticeMode(settings.active_practice_mode), this.accountDatabase)
      } else {
        const [guestPracticeData, guestPreferences, guestPracticeMode] = await Promise.all([
          getPracticeData(guestDatabase),
          getPreferences(guestDatabase),
          getPracticeMode(guestDatabase),
        ])
        await replacePracticeData(guestPracticeData, this.accountDatabase)
        await savePreferences(guestPreferences, this.accountDatabase)
        await savePracticeMode(guestPracticeMode, this.accountDatabase)
        await enqueuePracticeDataSync(guestPracticeData, this.accountDatabase)
        await enqueueSettingsSync(guestPreferences, this.accountDatabase)
        await enqueuePracticeModeSync(guestPracticeMode, this.accountDatabase)
        await this.flush()
      }
      this.onStatus('synced')
    } catch (error) {
      this.onStatus(navigator.onLine ? 'error' : 'offline', errorMessage(error))
      throw error
    }
  }

  async queueLibrary(figures: readonly Figure[]): Promise<void> {
    const current = await getPracticeData(this.accountDatabase)
    await enqueuePracticeDataSync({
      ...current,
      rueda: {
        ...current.rueda,
        figures: figures.map((figure) => ({ ...figure, practiceMode: 'rueda' })),
        selection: { activePresetId: null },
      },
    }, this.accountDatabase)
    await this.flushWhenOnline()
  }

  async queuePracticeData(snapshot: PracticeDataSnapshot): Promise<void> {
    await enqueuePracticeDataSync(snapshot, this.accountDatabase)
    await this.flushWhenOnline()
  }

  async queueSettings(preferences: SessionPreferences): Promise<void> {
    await enqueueSettingsSync(preferences, this.accountDatabase)
    await this.flushWhenOnline()
  }

  async queuePracticeMode(mode: PracticeMode): Promise<void> {
    await enqueuePracticeModeSync(mode, this.accountDatabase)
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
    if (operation.type === 'practice-data-replace') {
      const { error } = await this.client.rpc('replace_user_practice_data', {
        p_figures: operation.payload.figures.map((figure, sortOrder) => toRemoteFigure(figure, sortOrder)),
        p_presets: operation.payload.presets.map((preset, sortOrder) => toRemotePreset(preset, sortOrder)),
        p_active_preset_id: operation.payload.selection.activePresetId,
      })
      if (error) throw error
      return
    }
    if (operation.type === 'practice-modes-replace') {
      const { error } = await this.client.rpc('replace_user_practice_modes_v2', {
        p_rueda_figures: operation.payload.rueda.figures.map((figure, sortOrder) => toRemoteFigure(figure, sortOrder)),
        p_rueda_presets: operation.payload.rueda.presets.map((preset, sortOrder) => toRemotePreset(preset, sortOrder)),
        p_rueda_active_preset_id: operation.payload.rueda.selection.activePresetId,
        p_solo_figures: operation.payload.solo.figures.map((figure, sortOrder) => toRemoteFigure(figure, sortOrder)),
        p_solo_presets: operation.payload.solo.presets.map((preset, sortOrder) => toRemotePreset(preset, sortOrder)),
        p_solo_active_preset_id: operation.payload.solo.selection.activePresetId,
        p_speech: toRemoteSpeech(operation.payload),
      })
      if (error) throw error
      return
    }
    if (operation.type === 'practice-mode-replace') {
      const { error } = await this.client.from('account_settings').upsert({
        user_id: this.userId,
        active_practice_mode: operation.payload,
      }, { onConflict: 'user_id' })
      if (error) throw error
      return
    }
    const preferences = operation.payload
    const { error } = await this.client.from('account_settings').upsert({
      user_id: this.userId,
      bpm: preferences.bpm,
      duration_ms: preferences.durationMs,
      rhythm_pattern: preferences.rhythmPattern,
      spoken_calls_enabled: preferences.spokenCallsEnabled,
    }, { onConflict: 'user_id' })
    if (error) throw error
  }
}

function toRemotePreset(preset: FigurePreset, sortOrder: number) {
  return {
    id: preset.id,
    name: preset.name,
    figure_ids: [...preset.figureIds],
    sort_order: sortOrder,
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

function fromRemoteFigure(
  record: RemoteFigure,
  practiceMode: PracticeMode,
  speech: ReadonlyMap<string, Pick<Figure, 'spokenText' | 'speechLocale'>>,
): Figure {
  const pronunciation = speech.get(speechId(practiceMode, record.id))
  return {
    id: record.id,
    name: record.name,
    durationEightCounts: Math.min(16, Math.max(1, Math.round(record.duration_eight_counts))),
    selected: record.selected,
    frequency: validFrequency(record.frequency),
    practiceMode,
    spokenText: pronunciation?.spokenText ?? null,
    speechLocale: pronunciation?.speechLocale ?? defaultSpeechLocale(record.id, practiceMode),
  }
}

function fromRemotePreset(record: RemotePreset, practiceMode: PracticeMode): FigurePreset {
  return {
    id: record.id,
    name: record.name,
    figureIds: Array.isArray(record.figure_ids) ? record.figure_ids.filter((id): id is string => typeof id === 'string') : [],
    practiceMode,
  }
}

function fromRemoteSettings(record: RemoteSettings): SessionPreferences {
  return {
    bpm: Math.min(240, Math.max(80, Math.round(record.bpm))),
    durationMs: record.duration_ms === null ? null : Math.max(1, Math.round(record.duration_ms)),
    rhythmPattern: validRhythm(record.rhythm_pattern),
    spokenCallsEnabled: record.spoken_calls_enabled !== false,
  }
}

function validFrequency(value: string): FrequencyLevel {
  return value === 'rare' || value === 'frequent' ? value : 'normal'
}

function validRhythm(value: string): RhythmPattern {
  if (value === 'metronome' || value === 'salsa-two-three') return value
  return 'salsa-three-two'
}

function validPracticeMode(value: string): PracticeMode {
  return value === 'solo' ? 'solo' : 'rueda'
}

function toRemoteSpeech(snapshot: PracticeDataSnapshot) {
  return (['rueda', 'solo'] as const).flatMap((practiceMode) => snapshot[practiceMode].figures.map((figure) => ({
    practice_mode: practiceMode,
    figure_id: figure.id,
    spoken_text: normalizeSpokenText(figure.spokenText),
    speech_locale: validSpeechLocale(figure.speechLocale, defaultSpeechLocale(figure.id, practiceMode)),
  })))
}

function speechMap(records: readonly RemoteFigureSpeech[]): Map<string, Pick<Figure, 'spokenText' | 'speechLocale'>> {
  const result = new Map<string, Pick<Figure, 'spokenText' | 'speechLocale'>>()
  for (const record of records) {
    const practiceMode = record.practice_mode === 'solo' ? 'solo' : record.practice_mode === 'rueda' ? 'rueda' : null
    if (!practiceMode || !record.figure_id) continue
    result.set(speechId(practiceMode, record.figure_id), {
      spokenText: normalizeSpokenText(record.spoken_text),
      speechLocale: validSpeechLocale(record.speech_locale, defaultSpeechLocale(record.figure_id, practiceMode)),
    })
  }
  return result
}

function speechId(mode: PracticeMode, figureId: string): string {
  return `${mode}\u0000${figureId}`
}

function normalizeSpokenText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function validSpeechLocale(value: unknown, fallback: SpeechLocale): SpeechLocale {
  return typeof value === 'string' && SPEECH_LOCALES.includes(value as SpeechLocale) ? value as SpeechLocale : fallback
}

function defaultSpeechLocale(figureId: string, mode: PracticeMode): SpeechLocale {
  return mode === 'solo' && figureId === 'starter-solo-echo' ? 'en-US' : 'es-ES'
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Account data could not be synchronized.'
}
