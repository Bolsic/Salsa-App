import Dexie, { type Table } from 'dexie'
import type { Figure, FigurePreset, PracticeMode, RhythmPattern, SpeechLocale } from '../core'
import { SPEECH_LOCALES, validateFigure } from '../core'

export interface SessionPreferences {
  bpm: number
  durationMs: number | null
  rhythmPattern: RhythmPattern
  spokenCallsEnabled: boolean
}

export interface SpeechAudioCacheRecord {
  key: string
  blob: Blob
  mimeType: string
  byteLength: number
  lastUsedAt: number
}

export interface FigureSelectionState {
  activePresetId: string | null
}

export interface PracticeLibrarySnapshot {
  figures: Figure[]
  presets: FigurePreset[]
  selection: FigureSelectionState
}

export interface PracticeDataSnapshot {
  rueda: PracticeLibrarySnapshot
  solo: PracticeLibrarySnapshot
}

type LegacySessionPreferences = Partial<SessionPreferences> & {
  claveDirection?: 'two-three' | 'three-two'
}

interface FigureRecord extends Figure {
  sortOrder: number
}

interface FigurePresetRecord extends FigurePreset {
  sortOrder: number
  normalizedName: string
}

interface SessionSettingRecord {
  key: 'session'
  value: SessionPreferences
}

interface SelectionSettingRecord {
  key: 'figure-selection' | 'solo-figure-selection'
  value: FigureSelectionState
}

interface PracticeModeSettingRecord {
  key: 'practice-mode'
  value: PracticeMode
}

type SettingRecord = SessionSettingRecord | SelectionSettingRecord | PracticeModeSettingRecord

interface LegacyPracticeDataSnapshot {
  figures: Figure[]
  presets: FigurePreset[]
  selection: FigureSelectionState
}

export type SyncOperation =
  | { id: string; type: 'library-replace'; payload: Figure[]; createdAt: number }
  | { id: string; type: 'practice-data-replace'; payload: LegacyPracticeDataSnapshot; createdAt: number }
  | { id: string; type: 'practice-modes-replace'; payload: PracticeDataSnapshot; createdAt: number }
  | { id: string; type: 'practice-mode-replace'; payload: PracticeMode; createdAt: number }
  | { id: string; type: 'settings-replace'; payload: SessionPreferences; createdAt: number }

export const DEFAULT_PREFERENCES: SessionPreferences = {
  bpm: 180,
  durationMs: 10 * 60 * 1_000,
  rhythmPattern: 'salsa-three-two',
  spokenCallsEnabled: true,
}

export const MAX_SPEECH_CACHE_RECORDS = 500
export const MAX_SPEECH_CACHE_BYTES = 25 * 1024 * 1024
export const MAX_SPEECH_AUDIO_BYTES = 1_500_000

export const DEFAULT_PRACTICE_MODE: PracticeMode = 'rueda'
export const DEFAULT_SELECTION_STATE: FigureSelectionState = { activePresetId: null }

export const STARTER_FIGURES: readonly Figure[] = [
  starter('starter-guapea', 'Guapea', 1, 'rueda'),
  starter('starter-dile-que-no', 'Dile que no', 1, 'rueda'),
  starter('starter-enchufla', 'Enchufla', 1, 'rueda'),
  starter('starter-vacilala', 'Vacílala', 1, 'rueda'),
  starter('starter-exhibela', 'Exhibela', 1, 'rueda'),
  starter('starter-enchufla-doble', 'Enchufla doble', 2, 'rueda'),
]

export const SOLO_STARTER_FIGURES: readonly Figure[] = [
  starter('starter-solo-echo', 'Echo', 2, 'solo'),
  starter('starter-solo-son', 'Son', 2, 'solo'),
  starter('starter-solo-cumbia', 'Cumbia', 2, 'solo'),
]

export const ALL_FIGURES_PRESET_ID = 'starter-all-figures-preset'
export const ALL_SOLO_FIGURES_PRESET_ID = 'starter-all-solo-figures-preset'

export class SalsaDatabase extends Dexie {
  figures!: Table<FigureRecord, string>
  presets!: Table<FigurePresetRecord, string>
  soloFigures!: Table<FigureRecord, string>
  soloPresets!: Table<FigurePresetRecord, string>
  settings!: Table<SettingRecord, string>
  syncOperations!: Table<SyncOperation, string>
  speechAudio!: Table<SpeechAudioCacheRecord, string>

  constructor(name = 'salsa-practice-caller') {
    super(name)
    this.version(1).stores({
      figures: 'id, sortOrder, selected',
      settings: 'key',
    })
    this.version(2).stores({
      figures: 'id, sortOrder, selected',
      settings: 'key',
    }).upgrade(async (transaction) => {
      const settings = transaction.table<SettingRecord, string>('settings')
      const record = await settings.get('session') as SessionSettingRecord | undefined
      if (record) {
        await settings.put({ key: 'session', value: sanitizePreferences(record.value as LegacySessionPreferences) })
      }
    })
    this.version(3).stores({
      figures: 'id, sortOrder, selected',
      settings: 'key',
      syncOperations: 'id, type, createdAt',
    })
    this.version(4).stores({
      figures: 'id, sortOrder, selected',
      presets: 'id, sortOrder, &normalizedName',
      settings: 'key',
      syncOperations: 'id, type, createdAt',
    }).upgrade(async (transaction) => {
      const figures = transaction.table<FigureRecord, string>('figures')
      const presets = transaction.table<FigurePresetRecord, string>('presets')
      const settings = transaction.table<SettingRecord, string>('settings')
      const storedFigures = await figures.orderBy('sortOrder').toArray()
      if (storedFigures.length > 0 && (await presets.count()) === 0) {
        await presets.put(presetRecord(allFiguresPreset('rueda', storedFigures), 0))
      }
      if (!(await settings.get('figure-selection'))) {
        await settings.put({ key: 'figure-selection', value: DEFAULT_SELECTION_STATE })
      }
    })
    this.version(5).stores({
      figures: 'id, sortOrder, selected',
      presets: 'id, sortOrder, &normalizedName',
      soloFigures: 'id, sortOrder, selected',
      soloPresets: 'id, sortOrder, &normalizedName',
      settings: 'key',
      syncOperations: 'id, type, createdAt',
    }).upgrade(async (transaction) => {
      const figures = transaction.table<FigureRecord, string>('figures')
      const presets = transaction.table<FigurePresetRecord, string>('presets')
      const soloFigures = transaction.table<FigureRecord, string>('soloFigures')
      const soloPresets = transaction.table<FigurePresetRecord, string>('soloPresets')
      const settings = transaction.table<SettingRecord, string>('settings')
      await figures.toCollection().modify({ practiceMode: 'rueda' })
      await presets.toCollection().modify({ practiceMode: 'rueda' })
      if ((await soloFigures.count()) === 0) {
        await soloFigures.bulkPut(recordsFor(SOLO_STARTER_FIGURES))
        await soloPresets.put(presetRecord(allFiguresPreset('solo', SOLO_STARTER_FIGURES), 0))
      }
      if (!(await settings.get('solo-figure-selection'))) {
        await settings.put({ key: 'solo-figure-selection', value: DEFAULT_SELECTION_STATE })
      }
      if (!(await settings.get('practice-mode'))) {
        await settings.put({ key: 'practice-mode', value: DEFAULT_PRACTICE_MODE })
      }
    })
    this.version(6).stores({
      figures: 'id, sortOrder, selected',
      presets: 'id, sortOrder, &normalizedName',
      soloFigures: 'id, sortOrder, selected',
      soloPresets: 'id, sortOrder, &normalizedName',
      settings: 'key',
      syncOperations: 'id, type, createdAt',
      speechAudio: 'key, lastUsedAt',
    }).upgrade(async (transaction) => {
      const figures = transaction.table<FigureRecord, string>('figures')
      const soloFigures = transaction.table<FigureRecord, string>('soloFigures')
      const settings = transaction.table<SettingRecord, string>('settings')
      await figures.toCollection().modify((record) => applySpeechDefaults(record, 'rueda'))
      await soloFigures.toCollection().modify((record) => applySpeechDefaults(record, 'solo'))
      const session = await settings.get('session') as SessionSettingRecord | undefined
      if (session) await settings.put({ key: 'session', value: sanitizePreferences(session.value) })
    })
  }
}

export const database = new SalsaDatabase()

export async function initializeDatabase(db: SalsaDatabase = database): Promise<void> {
  await db.transaction('rw', db.figures, db.presets, db.soloFigures, db.soloPresets, db.settings, async () => {
    const session = await db.settings.get('session')
    const ruedaSelection = await db.settings.get('figure-selection')
    const soloSelection = await db.settings.get('solo-figure-selection')
    const practiceMode = await db.settings.get('practice-mode')
    if (!session && (await db.figures.count()) === 0) await db.figures.bulkPut(recordsFor(STARTER_FIGURES))
    if (!session && (await db.soloFigures.count()) === 0) await db.soloFigures.bulkPut(recordsFor(SOLO_STARTER_FIGURES))
    if (!session) await db.settings.put({ key: 'session', value: DEFAULT_PREFERENCES })
    if (!ruedaSelection) {
      await ensureAllFiguresPreset('rueda', db)
      await db.settings.put({ key: 'figure-selection', value: DEFAULT_SELECTION_STATE })
    }
    if (!soloSelection) {
      await ensureAllFiguresPreset('solo', db)
      await db.settings.put({ key: 'solo-figure-selection', value: DEFAULT_SELECTION_STATE })
    }
    if (!practiceMode) await db.settings.put({ key: 'practice-mode', value: DEFAULT_PRACTICE_MODE })
  })
}

export async function listFigures(mode: PracticeMode, db: SalsaDatabase = database): Promise<Figure[]> {
  const records = await tablesFor(mode, db).figures.orderBy('sortOrder').toArray()
  return records.map((record) => toFigure(record, mode))
}

export async function listPresets(mode: PracticeMode, db: SalsaDatabase = database): Promise<FigurePreset[]> {
  const records = await tablesFor(mode, db).presets.orderBy('sortOrder').toArray()
  return records.map((record) => toPreset(record, mode))
}

export async function getSelectionState(mode: PracticeMode, db: SalsaDatabase = database): Promise<FigureSelectionState> {
  const record = await db.settings.get(selectionKey(mode)) as SelectionSettingRecord | undefined
  return { activePresetId: record?.value.activePresetId ?? null }
}

export async function getPracticeMode(db: SalsaDatabase = database): Promise<PracticeMode> {
  const record = await db.settings.get('practice-mode') as PracticeModeSettingRecord | undefined
  return validPracticeMode(record?.value)
}

export async function savePracticeMode(mode: PracticeMode, db: SalsaDatabase = database): Promise<PracticeMode> {
  await db.settings.put({ key: 'practice-mode', value: mode })
  return mode
}

export async function getPracticeData(db: SalsaDatabase = database): Promise<PracticeDataSnapshot> {
  const [rueda, solo] = await Promise.all([getLibraryData('rueda', db), getLibraryData('solo', db)])
  return { rueda, solo }
}

export async function saveFigure(
  input: Pick<Figure, 'name' | 'durationEightCounts'>
    & Partial<Pick<Figure, 'id' | 'selected' | 'frequency' | 'spokenText' | 'speechLocale'>>,
  mode: PracticeMode,
  db: SalsaDatabase = database,
): Promise<Figure> {
  const existing = input.id ? await tablesFor(mode, db).figures.get(input.id) : undefined
  const figure: Figure = {
    id: input.id ?? createId('figure'),
    name: input.name.trim(),
    durationEightCounts: input.durationEightCounts,
    selected: input.selected ?? true,
    frequency: input.frequency ?? 'normal',
    practiceMode: mode,
    spokenText: normalizeSpokenText(input.spokenText !== undefined ? input.spokenText : existing?.spokenText),
    speechLocale: validSpeechLocale(input.speechLocale ?? existing?.speechLocale, defaultSpeechLocale(input.id, mode)),
  }
  validateFigure(figure)
  const tables = tablesFor(mode, db)
  await db.transaction('rw', tables.figures, db.settings, async () => {
    const stored = await tables.figures.get(figure.id)
    const last = stored ? null : await tables.figures.orderBy('sortOrder').last()
    await tables.figures.put({ ...figure, sortOrder: stored?.sortOrder ?? (last?.sortOrder ?? -1) + 1 })
    if ((!stored && figure.selected) || (stored && stored.selected !== figure.selected)) {
      await writeSelectionState(mode, DEFAULT_SELECTION_STATE, db)
    }
  })
  return figure
}

export async function setFigureSelected(
  id: string,
  selected: boolean,
  mode: PracticeMode,
  db: SalsaDatabase = database,
): Promise<void> {
  const tables = tablesFor(mode, db)
  await db.transaction('rw', tables.figures, db.settings, async () => {
    const figure = await tables.figures.get(id)
    if (!figure) throw new Error('Figure not found.')
    await tables.figures.update(id, { selected })
    await writeSelectionState(mode, DEFAULT_SELECTION_STATE, db)
  })
}

export async function savePreset(
  input: Pick<FigurePreset, 'name' | 'figureIds'> & Partial<Pick<FigurePreset, 'id'>>,
  mode: PracticeMode,
  db: SalsaDatabase = database,
): Promise<FigurePreset> {
  const tables = tablesFor(mode, db)
  return db.transaction('rw', tables.figures, tables.presets, async () => {
    const figures = await tables.figures.orderBy('sortOrder').toArray()
    const preset = validateAndCanonicalizePreset({
      id: input.id ?? createId('preset'),
      name: input.name,
      figureIds: input.figureIds,
      practiceMode: mode,
    }, figures, mode)
    const duplicate = await tables.presets.where('normalizedName').equals(normalizeName(preset.name)).first()
    if (duplicate && duplicate.id !== preset.id) throw new Error('Preset names must be unique within a practice type.')
    const existing = await tables.presets.get(preset.id)
    const last = existing ? null : await tables.presets.orderBy('sortOrder').last()
    await tables.presets.put(presetRecord(preset, existing?.sortOrder ?? (last?.sortOrder ?? -1) + 1))
    return preset
  })
}

export async function applyPreset(id: string, mode: PracticeMode, db: SalsaDatabase = database): Promise<void> {
  const tables = tablesFor(mode, db)
  await db.transaction('rw', tables.figures, tables.presets, db.settings, async () => {
    const preset = await tables.presets.get(id)
    if (!preset || preset.practiceMode !== mode) throw new Error('Preset not found for this practice type.')
    const chosen = new Set(preset.figureIds)
    const figures = await tables.figures.toArray()
    await tables.figures.bulkPut(figures.map((figure) => ({ ...figure, selected: chosen.has(figure.id) })))
    await writeSelectionState(mode, { activePresetId: id }, db)
  })
}

export async function deletePreset(id: string, mode: PracticeMode, db: SalsaDatabase = database): Promise<void> {
  const tables = tablesFor(mode, db)
  await db.transaction('rw', tables.presets, db.settings, async () => {
    await tables.presets.delete(id)
    const selection = await getSelectionState(mode, db)
    if (selection.activePresetId === id) await writeSelectionState(mode, DEFAULT_SELECTION_STATE, db)
  })
}

export async function deleteFigure(id: string, mode: PracticeMode, db: SalsaDatabase = database): Promise<void> {
  const tables = tablesFor(mode, db)
  await db.transaction('rw', tables.figures, tables.presets, db.settings, async () => {
    await tables.figures.delete(id)
    await prunePresets(mode, new Set((await tables.figures.toArray()).map((figure) => figure.id)), db)
    await clearMissingActivePreset(mode, db)
  })
}

export async function restoreStarterFigures(mode: PracticeMode, db: SalsaDatabase = database): Promise<void> {
  const tables = tablesFor(mode, db)
  const starters = startersFor(mode)
  await db.transaction('rw', tables.figures, tables.presets, db.settings, async () => {
    await tables.figures.clear()
    await tables.figures.bulkPut(recordsFor(starters))
    await prunePresets(mode, new Set(starters.map((figure) => figure.id)), db)
    await writeSelectionState(mode, DEFAULT_SELECTION_STATE, db)
  })
}

/** Compatibility helper for queued operations created before practice modes existed. */
export async function replaceFigureLibrary(figures: readonly Figure[], db: SalsaDatabase = database): Promise<void> {
  const normalized = figures.map((figure) => ({ ...figure, practiceMode: 'rueda' as const }))
  for (const figure of normalized) validateFigure(figure)
  const tables = tablesFor('rueda', db)
  await db.transaction('rw', tables.figures, tables.presets, db.settings, async () => {
    await tables.figures.clear()
    if (normalized.length > 0) await tables.figures.bulkPut(recordsFor(normalized))
    await prunePresets('rueda', new Set(normalized.map((figure) => figure.id)), db)
    await writeSelectionState('rueda', DEFAULT_SELECTION_STATE, db)
  })
}

export async function replacePracticeData(snapshot: PracticeDataSnapshot, db: SalsaDatabase = database): Promise<void> {
  const rueda = canonicalizeLibrary(snapshot.rueda, 'rueda')
  const solo = canonicalizeLibrary(snapshot.solo, 'solo')
  await db.transaction('rw', db.figures, db.presets, db.soloFigures, db.soloPresets, db.settings, async () => {
    await replaceLibraryRecords(rueda, 'rueda', db)
    await replaceLibraryRecords(solo, 'solo', db)
  })
}

export async function getPreferences(db: SalsaDatabase = database): Promise<SessionPreferences> {
  const stored = (await db.settings.get('session') as SessionSettingRecord | undefined)?.value as LegacySessionPreferences | undefined
  return sanitizePreferences(stored)
}

export async function savePreferences(
  preferences: SessionPreferences,
  db: SalsaDatabase = database,
): Promise<SessionPreferences> {
  const value = sanitizePreferences(preferences)
  await db.settings.put({ key: 'session', value })
  return value
}

/** Retained so an already-queued v3 operation can still be flushed after upgrade. */
export async function enqueueLibrarySync(figures: readonly Figure[], db: SalsaDatabase): Promise<void> {
  await enqueueLatest({ type: 'library-replace', payload: figures.map((figure) => ({ ...figure })) }, db)
}

export async function enqueuePracticeDataSync(snapshot: PracticeDataSnapshot, db: SalsaDatabase): Promise<void> {
  const payload = clonePracticeData(snapshot)
  await db.transaction('rw', db.syncOperations, async () => {
    await db.syncOperations.where('type').anyOf('library-replace', 'practice-data-replace', 'practice-modes-replace').delete()
    await db.syncOperations.add({ id: createId('sync'), type: 'practice-modes-replace', payload, createdAt: Date.now() })
  })
}

export async function enqueuePracticeModeSync(mode: PracticeMode, db: SalsaDatabase): Promise<void> {
  await enqueueLatest({ type: 'practice-mode-replace', payload: mode }, db)
}

export async function enqueueSettingsSync(preferences: SessionPreferences, db: SalsaDatabase): Promise<void> {
  await enqueueLatest({ type: 'settings-replace', payload: { ...preferences } }, db)
}

export async function listSyncOperations(db: SalsaDatabase): Promise<SyncOperation[]> {
  return db.syncOperations.orderBy('createdAt').toArray()
}

export async function deleteSyncOperation(id: string, db: SalsaDatabase): Promise<void> {
  await db.syncOperations.delete(id)
}

export async function getSpeechAudio(key: string, db: SalsaDatabase = database): Promise<SpeechAudioCacheRecord | null> {
  const record = await db.speechAudio.get(key)
  if (!record) return null
  if (!isBlob(record.blob) || record.byteLength <= 0 || record.byteLength > MAX_SPEECH_AUDIO_BYTES || record.blob.size !== record.byteLength || record.mimeType !== 'audio/mpeg') {
    await db.speechAudio.delete(key)
    return null
  }
  const lastUsedAt = Date.now()
  const refreshed = {
    ...record,
    blob: record.blob.slice(0, record.blob.size, record.blob.type),
    lastUsedAt,
  }
  await db.speechAudio.put(refreshed)
  return refreshed
}

export async function putSpeechAudio(
  record: Omit<SpeechAudioCacheRecord, 'lastUsedAt'> & Partial<Pick<SpeechAudioCacheRecord, 'lastUsedAt'>>,
  db: SalsaDatabase = database,
): Promise<void> {
  if (record.mimeType !== 'audio/mpeg' || !isBlob(record.blob) || record.byteLength <= 0 || record.byteLength > MAX_SPEECH_AUDIO_BYTES || record.blob.size !== record.byteLength) {
    throw new Error('Only non-empty MP3 speech audio can be cached.')
  }
  await db.transaction('rw', db.speechAudio, async () => {
    await db.speechAudio.put({ ...record, lastUsedAt: record.lastUsedAt ?? Date.now() })
    await pruneSpeechAudioCache(db)
  })
}

export async function deleteSpeechAudio(key: string, db: SalsaDatabase = database): Promise<void> {
  await db.speechAudio.delete(key)
}

async function getLibraryData(mode: PracticeMode, db: SalsaDatabase): Promise<PracticeLibrarySnapshot> {
  const [figures, presets, selection] = await Promise.all([
    listFigures(mode, db),
    listPresets(mode, db),
    getSelectionState(mode, db),
  ])
  return { figures, presets, selection }
}

async function enqueueLatest(
  operation: { type: 'library-replace'; payload: Figure[] }
    | { type: 'practice-mode-replace'; payload: PracticeMode }
    | { type: 'settings-replace'; payload: SessionPreferences },
  db: SalsaDatabase,
): Promise<void> {
  await db.transaction('rw', db.syncOperations, async () => {
    await db.syncOperations.where('type').equals(operation.type).delete()
    await db.syncOperations.add({ ...operation, id: createId('sync'), createdAt: Date.now() } as SyncOperation)
  })
}

async function ensureAllFiguresPreset(mode: PracticeMode, db: SalsaDatabase): Promise<void> {
  const tables = tablesFor(mode, db)
  const figures = await tables.figures.orderBy('sortOrder').toArray()
  if (figures.length > 0 && (await tables.presets.count()) === 0) {
    await tables.presets.put(presetRecord(allFiguresPreset(mode, figures), 0))
  }
}

async function prunePresets(mode: PracticeMode, allowedIds: Set<string>, db: SalsaDatabase): Promise<void> {
  const presets = tablesFor(mode, db).presets
  for (const preset of await presets.toArray()) {
    const figureIds = preset.figureIds.filter((id, index, values) => allowedIds.has(id) && values.indexOf(id) === index)
    if (figureIds.length === 0) await presets.delete(preset.id)
    else if (figureIds.length !== preset.figureIds.length) await presets.put({ ...preset, figureIds })
  }
}

async function clearMissingActivePreset(mode: PracticeMode, db: SalsaDatabase): Promise<void> {
  const selection = await getSelectionState(mode, db)
  if (selection.activePresetId && !(await tablesFor(mode, db).presets.get(selection.activePresetId))) {
    await writeSelectionState(mode, DEFAULT_SELECTION_STATE, db)
  }
}

async function writeSelectionState(mode: PracticeMode, selection: FigureSelectionState, db: SalsaDatabase): Promise<void> {
  await db.settings.put({ key: selectionKey(mode), value: { ...selection } })
}

function canonicalizeLibrary(snapshot: PracticeLibrarySnapshot, mode: PracticeMode): PracticeLibrarySnapshot {
  if (snapshot.figures.some((figure) => figure.practiceMode !== mode)
    || snapshot.presets.some((preset) => preset.practiceMode !== mode)) {
    throw new Error('Practice data must remain within its practice type.')
  }
  const figures = snapshot.figures.map((figure) => ({ ...figure }))
  for (const figure of figures) validateFigure(figure)
  const presets = validatePresetCollection(snapshot.presets, figures, mode)
  const activePresetId = validActivePreset(snapshot.selection.activePresetId, figures, presets)
    ? snapshot.selection.activePresetId
    : null
  return { figures, presets, selection: { activePresetId } }
}

async function replaceLibraryRecords(snapshot: PracticeLibrarySnapshot, mode: PracticeMode, db: SalsaDatabase): Promise<void> {
  const tables = tablesFor(mode, db)
  await tables.figures.clear()
  await tables.presets.clear()
  if (snapshot.figures.length > 0) await tables.figures.bulkPut(recordsFor(snapshot.figures))
  if (snapshot.presets.length > 0) await tables.presets.bulkPut(snapshot.presets.map(presetRecord))
  await writeSelectionState(mode, snapshot.selection, db)
}

function validatePresetCollection(
  presets: readonly FigurePreset[],
  figures: readonly Figure[],
  mode: PracticeMode,
): FigurePreset[] {
  const names = new Set<string>()
  return presets.map((preset) => {
    const canonical = validateAndCanonicalizePreset(preset, figures, mode)
    const normalizedName = normalizeName(canonical.name)
    if (names.has(normalizedName)) throw new Error('Preset names must be unique within a practice type.')
    names.add(normalizedName)
    return canonical
  })
}

function validateAndCanonicalizePreset(
  preset: FigurePreset,
  figures: readonly Pick<Figure, 'id' | 'practiceMode'>[],
  mode: PracticeMode,
): FigurePreset {
  if (preset.practiceMode !== mode || figures.some((figure) => figure.practiceMode !== mode)) {
    throw new Error('Preset figures must belong to the same practice type.')
  }
  const name = preset.name.trim()
  if (!name || name.length > 80) throw new Error('Preset name must contain between 1 and 80 characters.')
  const requested = new Set(preset.figureIds)
  const figureIds = figures.map((figure) => figure.id).filter((id) => requested.has(id))
  if (figureIds.length === 0) throw new Error('Preset must contain at least one figure.')
  if (figureIds.length !== requested.size) throw new Error('Preset contains an unknown figure.')
  return { id: preset.id, name, figureIds, practiceMode: mode }
}

function validActivePreset(activePresetId: string | null, figures: readonly Figure[], presets: readonly FigurePreset[]): boolean {
  if (!activePresetId) return false
  const preset = presets.find((candidate) => candidate.id === activePresetId)
  if (!preset) return false
  const selected = figures.filter((figure) => figure.selected).map((figure) => figure.id)
  return selected.length === preset.figureIds.length && selected.every((id) => preset.figureIds.includes(id))
}

function recordsFor(figures: readonly Figure[]): FigureRecord[] {
  return figures.map((figure, sortOrder) => ({ ...figure, sortOrder }))
}

function presetRecord(preset: FigurePreset, sortOrder = 0): FigurePresetRecord {
  return { ...preset, figureIds: [...preset.figureIds], normalizedName: normalizeName(preset.name), sortOrder }
}

function toFigure(record: FigureRecord, mode: PracticeMode): Figure {
  return {
    id: record.id,
    name: record.name,
    durationEightCounts: record.durationEightCounts,
    selected: record.selected,
    frequency: record.frequency,
    practiceMode: mode,
    spokenText: normalizeSpokenText(record.spokenText),
    speechLocale: validSpeechLocale(record.speechLocale, defaultSpeechLocale(record.id, mode)),
  }
}

function toPreset(record: FigurePresetRecord, mode: PracticeMode): FigurePreset {
  return { id: record.id, name: record.name, figureIds: [...record.figureIds], practiceMode: mode }
}

function allFiguresPreset(mode: PracticeMode, figures: readonly Pick<Figure, 'id'>[]): FigurePreset {
  return {
    id: mode === 'rueda' ? ALL_FIGURES_PRESET_ID : ALL_SOLO_FIGURES_PRESET_ID,
    name: 'All figures',
    figureIds: figures.map((figure) => figure.id),
    practiceMode: mode,
  }
}

function tablesFor(mode: PracticeMode, db: SalsaDatabase) {
  return mode === 'rueda'
    ? { figures: db.figures, presets: db.presets }
    : { figures: db.soloFigures, presets: db.soloPresets }
}

function selectionKey(mode: PracticeMode): SelectionSettingRecord['key'] {
  return mode === 'rueda' ? 'figure-selection' : 'solo-figure-selection'
}

function startersFor(mode: PracticeMode): readonly Figure[] {
  return mode === 'rueda' ? STARTER_FIGURES : SOLO_STARTER_FIGURES
}

function clonePracticeData(snapshot: PracticeDataSnapshot): PracticeDataSnapshot {
  return {
    rueda: cloneLibrary(snapshot.rueda),
    solo: cloneLibrary(snapshot.solo),
  }
}

function cloneLibrary(snapshot: PracticeLibrarySnapshot): PracticeLibrarySnapshot {
  return {
    figures: snapshot.figures.map((figure) => ({ ...figure })),
    presets: snapshot.presets.map((preset) => ({ ...preset, figureIds: [...preset.figureIds] })),
    selection: { ...snapshot.selection },
  }
}

function normalizeName(name: string): string {
  return name.trim().toLowerCase()
}

function sanitizePreferences(value?: LegacySessionPreferences): SessionPreferences {
  const bpm = Number.isInteger(value?.bpm) ? Math.min(240, Math.max(80, value?.bpm ?? 180)) : 180
  const durationMs = value?.durationMs === null || (typeof value?.durationMs === 'number' && value.durationMs > 0)
    ? value.durationMs
    : DEFAULT_PREFERENCES.durationMs
  const rhythmPattern: RhythmPattern = value?.rhythmPattern === 'metronome'
    || value?.rhythmPattern === 'salsa-two-three'
    || value?.rhythmPattern === 'salsa-three-two'
    ? value.rhythmPattern
    : value?.claveDirection === 'two-three'
      ? 'salsa-two-three'
      : 'salsa-three-two'
  const spokenCallsEnabled = value?.spokenCallsEnabled !== false
  return { bpm, durationMs, rhythmPattern, spokenCallsEnabled }
}

function validPracticeMode(value: unknown): PracticeMode {
  return value === 'solo' ? 'solo' : 'rueda'
}

function starter(
  id: string,
  name: string,
  durationEightCounts: number,
  practiceMode: PracticeMode,
): Figure {
  return {
    id,
    name,
    durationEightCounts,
    selected: true,
    frequency: 'normal',
    practiceMode,
    spokenText: null,
    speechLocale: defaultSpeechLocale(id, practiceMode),
  }
}

function applySpeechDefaults(record: FigureRecord, mode: PracticeMode): void {
  record.spokenText = normalizeSpokenText(record.spokenText)
  record.speechLocale = validSpeechLocale(record.speechLocale, defaultSpeechLocale(record.id, mode))
}

function normalizeSpokenText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function validSpeechLocale(value: unknown, fallback: SpeechLocale): SpeechLocale {
  return typeof value === 'string' && SPEECH_LOCALES.includes(value as SpeechLocale) ? value as SpeechLocale : fallback
}

function defaultSpeechLocale(id: string | undefined, mode: PracticeMode): SpeechLocale {
  return mode === 'solo' && id === 'starter-solo-echo' ? 'en-US' : 'es-ES'
}

async function pruneSpeechAudioCache(db: SalsaDatabase): Promise<void> {
  const records = await db.speechAudio.orderBy('lastUsedAt').toArray()
  let bytes = records.reduce((total, record) => total + Math.max(0, record.byteLength), 0)
  let count = records.length
  const expired: string[] = []
  for (const record of records) {
    if (count <= MAX_SPEECH_CACHE_RECORDS && bytes <= MAX_SPEECH_CACHE_BYTES) break
    expired.push(record.key)
    count -= 1
    bytes -= Math.max(0, record.byteLength)
  }
  if (expired.length > 0) await db.speechAudio.bulkDelete(expired)
}

function isBlob(value: unknown): value is Blob {
  return typeof value === 'object' && value !== null
    && typeof (value as Blob).size === 'number'
    && typeof (value as Blob).type === 'string'
    && typeof (value as Blob).arrayBuffer === 'function'
    && typeof (value as Blob).slice === 'function'
}

function createId(prefix: string): string {
  return globalThis.crypto?.randomUUID?.() ?? `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`
}
