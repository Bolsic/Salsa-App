import { afterEach, describe, expect, it } from 'vitest'
import Dexie from 'dexie'
import {
  DEFAULT_PREFERENCES,
  STARTER_FIGURES,
  SalsaDatabase,
  deleteFigure,
  getPreferences,
  initializeDatabase,
  listFigures,
  restoreStarterFigures,
  saveFigure,
  savePreferences,
} from '../../src/data'

const openDatabases: SalsaDatabase[] = []

afterEach(async () => {
  for (const db of openDatabases.splice(0)) {
    db.close()
    await db.delete()
  }
})

describe('figure persistence', () => {
  it('seeds the editable starter library and default preferences', async () => {
    const db = createDatabase()
    await initializeDatabase(db)
    expect(await listFigures(db)).toEqual(STARTER_FIGURES)
    expect(await getPreferences(db)).toEqual(DEFAULT_PREFERENCES)
  })

  it('supports create, update, selection, and deletion', async () => {
    const db = createDatabase()
    await initializeDatabase(db)
    const created = await saveFigure({ name: '  Setenta  ', durationEightCounts: 3 }, db)
    expect(created).toMatchObject({ name: 'Setenta', durationEightCounts: 3, selected: true, frequency: 'normal' })

    await saveFigure({ ...created, selected: false, durationEightCounts: 4 }, db)
    expect((await listFigures(db)).find((figure) => figure.id === created.id)).toMatchObject({ selected: false, durationEightCounts: 4 })
    await deleteFigure(created.id, db)
    expect((await listFigures(db)).some((figure) => figure.id === created.id)).toBe(false)
  })

  it('validates names and durations', async () => {
    const db = createDatabase()
    await initializeDatabase(db)
    await expect(saveFigure({ name: ' ', durationEightCounts: 1 }, db)).rejects.toThrow('must not be blank')
    await expect(saveFigure({ name: 'Setenta', durationEightCounts: 17 }, db)).rejects.toThrow('between 1 and 16')
  })

  it('restores starter figures transactionally', async () => {
    const db = createDatabase()
    await initializeDatabase(db)
    await saveFigure({ name: 'Custom', durationEightCounts: 2 }, db)
    await restoreStarterFigures(db)
    expect(await listFigures(db)).toEqual(STARTER_FIGURES)
  })

  it('survives database close, reopen, and application reinitialization', async () => {
    const name = uniqueName()
    const first = new SalsaDatabase(name)
    openDatabases.push(first)
    await initializeDatabase(first)
    await saveFigure({ name: 'Sombrero', durationEightCounts: 2 }, first)
    await savePreferences({ bpm: 205, durationMs: null, rhythmPattern: 'metronome' }, first)
    first.close()

    const second = new SalsaDatabase(name)
    openDatabases.push(second)
    await initializeDatabase(second)
    expect((await listFigures(second)).some((figure) => figure.name === 'Sombrero')).toBe(true)
    expect(await getPreferences(second)).toEqual({ bpm: 205, durationMs: null, rhythmPattern: 'metronome' })
  })

  it('migrates the previous clave-direction setting to its matching salsa rhythm', async () => {
    const name = uniqueName()
    const legacy = new Dexie(name)
    legacy.version(1).stores({ figures: 'id, sortOrder, selected', settings: 'key' })
    await legacy.table('settings').put({
      key: 'session',
      value: { bpm: 190, durationMs: 300_000, claveDirection: 'two-three' },
    })
    legacy.close()

    const current = new SalsaDatabase(name)
    openDatabases.push(current)
    await initializeDatabase(current)
    expect(await getPreferences(current)).toEqual({
      bpm: 190,
      durationMs: 300_000,
      rhythmPattern: 'salsa-two-three',
    })
  })
})

function createDatabase(): SalsaDatabase {
  const db = new SalsaDatabase(uniqueName())
  openDatabases.push(db)
  return db
}

function uniqueName(): string {
  return `salsa-test-${crypto.randomUUID()}`
}
