import Dexie, { type Table } from 'dexie'
import type { Figure, RhythmPattern } from '../core'
import { validateFigure } from '../core'

export interface SessionPreferences {
  bpm: number
  durationMs: number | null
  rhythmPattern: RhythmPattern
}

type LegacySessionPreferences = Partial<SessionPreferences> & {
  claveDirection?: 'two-three' | 'three-two'
}

interface FigureRecord extends Figure {
  sortOrder: number
}

interface SettingRecord {
  key: 'session'
  value: SessionPreferences
}

export type SyncOperation =
  | { id: string; type: 'library-replace'; payload: Figure[]; createdAt: number }
  | { id: string; type: 'settings-replace'; payload: SessionPreferences; createdAt: number }

export const DEFAULT_PREFERENCES: SessionPreferences = {
  bpm: 180,
  durationMs: 10 * 60 * 1_000,
  rhythmPattern: 'salsa-three-two',
}

export const STARTER_FIGURES: readonly Figure[] = [
  starter('starter-guapea', 'Guapea'),
  starter('starter-dile-que-no', 'Dile que no'),
  starter('starter-enchufla', 'Enchufla'),
  starter('starter-vacilala', 'Vacílala'),
  starter('starter-exhibela', 'Exhibela'),
  starter('starter-enchufla-doble', 'Enchufla doble', 2),
]

export class SalsaDatabase extends Dexie {
  figures!: Table<FigureRecord, string>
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
      const record = await settings.get('session')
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
  }
}

export const database = new SalsaDatabase()

export async function initializeDatabase(db: SalsaDatabase = database): Promise<void> {
  await db.transaction('rw', db.figures, db.settings, async () => {
    const hasSettings = Boolean(await db.settings.get('session'))
    if (!hasSettings && (await db.figures.count()) === 0) {
      await db.figures.bulkPut(recordsFor(STARTER_FIGURES))
    }
    if (!hasSettings) {
      await db.settings.put({ key: 'session', value: DEFAULT_PREFERENCES })
    }
  })
}

export async function listFigures(db: SalsaDatabase = database): Promise<Figure[]> {
  const records = await db.figures.orderBy('sortOrder').toArray()
  return records.map((record) => ({
    id: record.id,
    name: record.name,
    durationEightCounts: record.durationEightCounts,
    selected: record.selected,
    frequency: record.frequency,
  }))
}

export async function saveFigure(
  input: Pick<Figure, 'name' | 'durationEightCounts'> & Partial<Pick<Figure, 'id' | 'selected' | 'frequency'>>,
  db: SalsaDatabase = database,
): Promise<Figure> {
  const figure: Figure = {
    id: input.id ?? createId(),
    name: input.name.trim(),
    durationEightCounts: input.durationEightCounts,
    selected: input.selected ?? true,
    frequency: input.frequency ?? 'normal',
  }
  validateFigure(figure)
  const existing = await db.figures.get(figure.id)
  const last = existing ? null : await db.figures.orderBy('sortOrder').last()
  await db.figures.put({ ...figure, sortOrder: existing?.sortOrder ?? (last?.sortOrder ?? -1) + 1 })
  return figure
}

export async function deleteFigure(id: string, db: SalsaDatabase = database): Promise<void> {
  await db.figures.delete(id)
}

export async function restoreStarterFigures(db: SalsaDatabase = database): Promise<void> {
  await db.transaction('rw', db.figures, async () => {
    await db.figures.clear()
    await db.figures.bulkPut(recordsFor(STARTER_FIGURES))
  })
}

export async function replaceFigureLibrary(figures: readonly Figure[], db: SalsaDatabase = database): Promise<void> {
  for (const figure of figures) validateFigure(figure)
  await db.transaction('rw', db.figures, async () => {
    await db.figures.clear()
    if (figures.length > 0) await db.figures.bulkPut(recordsFor(figures))
  })
}

export async function getPreferences(db: SalsaDatabase = database): Promise<SessionPreferences> {
  const stored = (await db.settings.get('session'))?.value as LegacySessionPreferences | undefined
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

export async function enqueueSettingsSync(preferences: SessionPreferences, db: SalsaDatabase): Promise<void> {
  await enqueueLatest({ type: 'settings-replace', payload: { ...preferences } }, db)
}

export async function listSyncOperations(db: SalsaDatabase): Promise<SyncOperation[]> {
  return db.syncOperations.orderBy('createdAt').toArray()
}

export async function deleteSyncOperation(id: string, db: SalsaDatabase): Promise<void> {
  await db.syncOperations.delete(id)
}

async function enqueueLatest(
  operation: Pick<SyncOperation, 'type' | 'payload'>,
  db: SalsaDatabase,
): Promise<void> {
  await db.transaction('rw', db.syncOperations, async () => {
    await db.syncOperations.where('type').equals(operation.type).delete()
    await db.syncOperations.add({
      ...operation,
      id: createId(),
      createdAt: Date.now(),
    } as SyncOperation)
  })
}

function recordsFor(figures: readonly Figure[]): FigureRecord[] {
  return figures.map((figure, sortOrder) => ({ ...figure, sortOrder }))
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

function createId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `figure-${Date.now()}-${Math.random().toString(16).slice(2)}`
}
