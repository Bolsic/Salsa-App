import Dexie, { type Table } from 'dexie'
import type { Figure, FigurePreset, RhythmPattern } from '../core'
import { validateFigure } from '../core'

export interface SessionPreferences {
  bpm: number
  durationMs: number | null
  rhythmPattern: RhythmPattern
}

export interface FigureSelectionState {
  activePresetId: string | null
}

export interface PracticeDataSnapshot {
  figures: Figure[]
  presets: FigurePreset[]
  selection: FigureSelectionState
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
  key: 'figure-selection'
  value: FigureSelectionState
}

type SettingRecord = SessionSettingRecord | SelectionSettingRecord

export type SyncOperation =
  | { id: string; type: 'library-replace'; payload: Figure[]; createdAt: number }
  | { id: string; type: 'practice-data-replace'; payload: PracticeDataSnapshot; createdAt: number }
  | { id: string; type: 'settings-replace'; payload: SessionPreferences; createdAt: number }

export const DEFAULT_PREFERENCES: SessionPreferences = {
  bpm: 180,
  durationMs: 10 * 60 * 1_000,
  rhythmPattern: 'salsa-three-two',
}

export const DEFAULT_SELECTION_STATE: FigureSelectionState = { activePresetId: null }

export const STARTER_FIGURES: readonly Figure[] = [
  starter('starter-guapea', 'Guapea'),
  starter('starter-dile-que-no', 'Dile que no'),
  starter('starter-enchufla', 'Enchufla'),
  starter('starter-vacilala', 'Vacílala'),
  starter('starter-exhibela', 'Exhibela'),
  starter('starter-enchufla-doble', 'Enchufla doble', 2),
]

export const ALL_FIGURES_PRESET_ID = 'starter-all-figures-preset'

export class SalsaDatabase extends Dexie {
  figures!: Table<FigureRecord, string>
  presets!: Table<FigurePresetRecord, string>
  settings!: Table<SettingRecord, string>
  syncOperations!: Table<SyncOperation, string>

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
        await settings.put({
          key: 'session',
          value: sanitizePreferences(record.value as LegacySessionPreferences),
        })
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
        await presets.put(presetRecord(allFiguresPreset(storedFigures), 0))
      }
      if (!(await settings.get('figure-selection'))) {
        await settings.put({ key: 'figure-selection', value: DEFAULT_SELECTION_STATE })
      }
    })
  }
}

export const database = new SalsaDatabase()

export async function initializeDatabase(db: SalsaDatabase = database): Promise<void> {
  await db.transaction('rw', db.figures, db.presets, db.settings, async () => {
    const session = await db.settings.get('session')
    const selection = await db.settings.get('figure-selection')
    if (!session && (await db.figures.count()) === 0) {
      await db.figures.bulkPut(recordsFor(STARTER_FIGURES))
    }
    if (!session) {
      await db.settings.put({ key: 'session', value: DEFAULT_PREFERENCES })
    }
    if (!selection) {
      const figures = await db.figures.orderBy('sortOrder').toArray()
      if (figures.length > 0 && (await db.presets.count()) === 0) {
        await db.presets.put(presetRecord(allFiguresPreset(figures), 0))
      }
      await db.settings.put({ key: 'figure-selection', value: DEFAULT_SELECTION_STATE })
    }
  })
}

export async function listFigures(db: SalsaDatabase = database): Promise<Figure[]> {
  const records = await db.figures.orderBy('sortOrder').toArray()
  return records.map(toFigure)
}

export async function listPresets(db: SalsaDatabase = database): Promise<FigurePreset[]> {
  const records = await db.presets.orderBy('sortOrder').toArray()
  return records.map(toPreset)
}

export async function getSelectionState(db: SalsaDatabase = database): Promise<FigureSelectionState> {
  const record = await db.settings.get('figure-selection') as SelectionSettingRecord | undefined
  return { activePresetId: record?.value.activePresetId ?? null }
}

export async function getPracticeData(db: SalsaDatabase = database): Promise<PracticeDataSnapshot> {
  const [figures, presets, selection] = await Promise.all([
    listFigures(db),
    listPresets(db),
    getSelectionState(db),
  ])
  return { figures, presets, selection }
}

export async function saveFigure(
  input: Pick<Figure, 'name' | 'durationEightCounts'> & Partial<Pick<Figure, 'id' | 'selected' | 'frequency'>>,
  db: SalsaDatabase = database,
): Promise<Figure> {
  const figure: Figure = {
    id: input.id ?? createId('figure'),
    name: input.name.trim(),
    durationEightCounts: input.durationEightCounts,
    selected: input.selected ?? true,
    frequency: input.frequency ?? 'normal',
  }
  validateFigure(figure)
  await db.transaction('rw', db.figures, db.settings, async () => {
    const existing = await db.figures.get(figure.id)
    const last = existing ? null : await db.figures.orderBy('sortOrder').last()
    await db.figures.put({ ...figure, sortOrder: existing?.sortOrder ?? (last?.sortOrder ?? -1) + 1 })
    if ((!existing && figure.selected) || (existing && existing.selected !== figure.selected)) {
      await writeSelectionState(DEFAULT_SELECTION_STATE, db)
    }
  })
  return figure
}

export async function setFigureSelected(id: string, selected: boolean, db: SalsaDatabase = database): Promise<void> {
  await db.transaction('rw', db.figures, db.settings, async () => {
    const figure = await db.figures.get(id)
    if (!figure) throw new Error('Figure not found.')
    await db.figures.update(id, { selected })
    await writeSelectionState(DEFAULT_SELECTION_STATE, db)
  })
}

export async function savePreset(
  input: Pick<FigurePreset, 'name' | 'figureIds'> & Partial<Pick<FigurePreset, 'id'>>,
  db: SalsaDatabase = database,
): Promise<FigurePreset> {
  return db.transaction('rw', db.figures, db.presets, async () => {
    const figures = await db.figures.orderBy('sortOrder').toArray()
    const preset = validateAndCanonicalizePreset({
      id: input.id ?? createId('preset'),
      name: input.name,
      figureIds: input.figureIds,
    }, figures)
    const duplicate = await db.presets.where('normalizedName').equals(normalizeName(preset.name)).first()
    if (duplicate && duplicate.id !== preset.id) throw new Error('Preset names must be unique.')
    const existing = await db.presets.get(preset.id)
    const last = existing ? null : await db.presets.orderBy('sortOrder').last()
    await db.presets.put(presetRecord(preset, existing?.sortOrder ?? (last?.sortOrder ?? -1) + 1))
    return preset
  })
}

export async function applyPreset(id: string, db: SalsaDatabase = database): Promise<void> {
  await db.transaction('rw', db.figures, db.presets, db.settings, async () => {
    const preset = await db.presets.get(id)
    if (!preset) throw new Error('Preset not found.')
    const chosen = new Set(preset.figureIds)
    const figures = await db.figures.toArray()
    await db.figures.bulkPut(figures.map((figure) => ({ ...figure, selected: chosen.has(figure.id) })))
    await writeSelectionState({ activePresetId: id }, db)
  })
}

export async function deletePreset(id: string, db: SalsaDatabase = database): Promise<void> {
  await db.transaction('rw', db.presets, db.settings, async () => {
    await db.presets.delete(id)
    const selection = await getSelectionState(db)
    if (selection.activePresetId === id) await writeSelectionState(DEFAULT_SELECTION_STATE, db)
  })
}

export async function deleteFigure(id: string, db: SalsaDatabase = database): Promise<void> {
  await db.transaction('rw', db.figures, db.presets, db.settings, async () => {
    await db.figures.delete(id)
    await prunePresets(new Set((await db.figures.toArray()).map((figure) => figure.id)), db)
    await clearMissingActivePreset(db)
  })
}

export async function restoreStarterFigures(db: SalsaDatabase = database): Promise<void> {
  await db.transaction('rw', db.figures, db.presets, db.settings, async () => {
    await db.figures.clear()
    await db.figures.bulkPut(recordsFor(STARTER_FIGURES))
    await prunePresets(new Set(STARTER_FIGURES.map((figure) => figure.id)), db)
    await writeSelectionState(DEFAULT_SELECTION_STATE, db)
  })
}

export async function replaceFigureLibrary(figures: readonly Figure[], db: SalsaDatabase = database): Promise<void> {
  for (const figure of figures) validateFigure(figure)
  await db.transaction('rw', db.figures, db.presets, db.settings, async () => {
    await db.figures.clear()
    if (figures.length > 0) await db.figures.bulkPut(recordsFor(figures))
    await prunePresets(new Set(figures.map((figure) => figure.id)), db)
    await writeSelectionState(DEFAULT_SELECTION_STATE, db)
  })
}

export async function replacePracticeData(
  figures: readonly Figure[],
  presets: readonly FigurePreset[],
  selection: FigureSelectionState,
  db: SalsaDatabase = database,
): Promise<void> {
  for (const figure of figures) validateFigure(figure)
  const canonicalPresets = validatePresetCollection(presets, figures)
  const activePresetId = validActivePreset(selection.activePresetId, figures, canonicalPresets)
    ? selection.activePresetId
    : null
  await db.transaction('rw', db.figures, db.presets, db.settings, async () => {
    await db.figures.clear()
    await db.presets.clear()
    if (figures.length > 0) await db.figures.bulkPut(recordsFor(figures))
    if (canonicalPresets.length > 0) await db.presets.bulkPut(canonicalPresets.map(presetRecord))
    await writeSelectionState({ activePresetId }, db)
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

export async function enqueueLibrarySync(figures: readonly Figure[], db: SalsaDatabase): Promise<void> {
  await enqueueLatest({ type: 'library-replace', payload: figures.map((figure) => ({ ...figure })) }, db)
}

export async function enqueuePracticeDataSync(snapshot: PracticeDataSnapshot, db: SalsaDatabase): Promise<void> {
  const payload: PracticeDataSnapshot = {
    figures: snapshot.figures.map((figure) => ({ ...figure })),
    presets: snapshot.presets.map((preset) => ({ ...preset, figureIds: [...preset.figureIds] })),
    selection: { ...snapshot.selection },
  }
  await db.transaction('rw', db.syncOperations, async () => {
    await db.syncOperations.where('type').anyOf('library-replace', 'practice-data-replace').delete()
    await db.syncOperations.add({ id: createId('sync'), type: 'practice-data-replace', payload, createdAt: Date.now() })
  })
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

async function enqueueLatest(operation: Pick<SyncOperation, 'type' | 'payload'>, db: SalsaDatabase): Promise<void> {
  await db.transaction('rw', db.syncOperations, async () => {
    await db.syncOperations.where('type').equals(operation.type).delete()
    await db.syncOperations.add({ ...operation, id: createId('sync'), createdAt: Date.now() } as SyncOperation)
  })
}

async function prunePresets(allowedIds: Set<string>, db: SalsaDatabase): Promise<void> {
  const presets = await db.presets.toArray()
  for (const preset of presets) {
    const figureIds = preset.figureIds.filter((id, index, values) => allowedIds.has(id) && values.indexOf(id) === index)
    if (figureIds.length === 0) await db.presets.delete(preset.id)
    else if (figureIds.length !== preset.figureIds.length) await db.presets.put({ ...preset, figureIds })
  }
}

async function clearMissingActivePreset(db: SalsaDatabase): Promise<void> {
  const selection = await getSelectionState(db)
  if (selection.activePresetId && !(await db.presets.get(selection.activePresetId))) {
    await writeSelectionState(DEFAULT_SELECTION_STATE, db)
  }
}

async function writeSelectionState(selection: FigureSelectionState, db: SalsaDatabase): Promise<void> {
  await db.settings.put({ key: 'figure-selection', value: { ...selection } })
}

function validatePresetCollection(presets: readonly FigurePreset[], figures: readonly Figure[]): FigurePreset[] {
  const names = new Set<string>()
  return presets.map((preset) => {
    const canonical = validateAndCanonicalizePreset(preset, figures)
    const normalizedName = normalizeName(canonical.name)
    if (names.has(normalizedName)) throw new Error('Preset names must be unique.')
    names.add(normalizedName)
    return canonical
  })
}

function validateAndCanonicalizePreset(preset: FigurePreset, figures: readonly Pick<Figure, 'id'>[]): FigurePreset {
  const name = preset.name.trim()
  if (!name || name.length > 80) throw new Error('Preset name must contain between 1 and 80 characters.')
  const requested = new Set(preset.figureIds)
  const figureIds = figures.map((figure) => figure.id).filter((id) => requested.has(id))
  if (figureIds.length === 0) throw new Error('Preset must contain at least one figure.')
  if (figureIds.length !== requested.size) throw new Error('Preset contains an unknown figure.')
  return { id: preset.id, name, figureIds }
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

function toFigure(record: FigureRecord): Figure {
  return {
    id: record.id,
    name: record.name,
    durationEightCounts: record.durationEightCounts,
    selected: record.selected,
    frequency: record.frequency,
  }
}

function toPreset(record: FigurePresetRecord): FigurePreset {
  return { id: record.id, name: record.name, figureIds: [...record.figureIds] }
}

function allFiguresPreset(figures: readonly Pick<Figure, 'id'>[]): FigurePreset {
  return { id: ALL_FIGURES_PRESET_ID, name: 'All figures', figureIds: figures.map((figure) => figure.id) }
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
  return { bpm, durationMs, rhythmPattern }
}

function starter(id: string, name: string, durationEightCounts = 1): Figure {
  return { id, name, durationEightCounts, selected: true, frequency: 'normal' }
}

function createId(prefix: string): string {
  return globalThis.crypto?.randomUUID?.() ?? `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`
}
