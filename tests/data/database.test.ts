import { afterEach, describe, expect, it } from 'vitest'
import Dexie from 'dexie'
import {
  ALL_FIGURES_PRESET_ID,
  DEFAULT_PREFERENCES,
  STARTER_FIGURES,
  SalsaDatabase,
  applyPreset,
  deleteFigure,
  deletePreset,
  enqueueLibrarySync,
  enqueuePracticeDataSync,
  getPreferences,
  getPracticeData,
  getSelectionState,
  initializeDatabase,
  listFigures,
  listPresets,
  restoreStarterFigures,
  enqueueSettingsSync,
  listSyncOperations,
  saveFigure,
  savePreset,
  savePreferences,
  setFigureSelected,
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
    expect(await listPresets(db)).toEqual([{
      id: ALL_FIGURES_PRESET_ID,
      name: 'All figures',
      figureIds: STARTER_FIGURES.map((figure) => figure.id),
    }])
    expect(await getSelectionState(db)).toEqual({ activePresetId: null })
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

  it('creates presets with unique names while allowing identical figure combinations', async () => {
    const db = createDatabase()
    await initializeDatabase(db)
    const figureIds = STARTER_FIGURES.slice(0, 2).map((figure) => figure.id)
    const first = await savePreset({ name: '  Beginner  ', figureIds }, db)
    const second = await savePreset({ name: 'Same moves', figureIds }, db)

    expect(first).toMatchObject({ name: 'Beginner', figureIds })
    expect(second.figureIds).toEqual(figureIds)
    await expect(savePreset({ name: 'beginner', figureIds: [STARTER_FIGURES[2].id] }, db)).rejects.toThrow('unique')
    await expect(savePreset({ name: 'Empty', figureIds: [] }, db)).rejects.toThrow('at least one')
  })

  it('applies a preset and clears its identity after manual selection', async () => {
    const db = createDatabase()
    await initializeDatabase(db)
    const preset = await savePreset({ name: 'Small set', figureIds: STARTER_FIGURES.slice(0, 2).map((figure) => figure.id) }, db)
    await applyPreset(preset.id, db)

    expect((await listFigures(db)).filter((figure) => figure.selected).map((figure) => figure.id)).toEqual(preset.figureIds)
    expect(await getSelectionState(db)).toEqual({ activePresetId: preset.id })

    await setFigureSelected(STARTER_FIGURES[2].id, true, db)
    expect(await getSelectionState(db)).toEqual({ activePresetId: null })
    expect((await listPresets(db)).find((candidate) => candidate.id === preset.id)?.figureIds).toEqual(preset.figureIds)
  })

  it('prunes deleted figures from presets and removes presets left empty', async () => {
    const db = createDatabase()
    await initializeDatabase(db)
    const keep = await savePreset({ name: 'Keep one', figureIds: STARTER_FIGURES.slice(0, 2).map((figure) => figure.id) }, db)
    const remove = await savePreset({ name: 'Remove me', figureIds: [STARTER_FIGURES[0].id] }, db)
    await applyPreset(keep.id, db)
    await deleteFigure(STARTER_FIGURES[0].id, db)

    expect((await listPresets(db)).find((preset) => preset.id === keep.id)?.figureIds).toEqual([STARTER_FIGURES[1].id])
    expect((await listPresets(db)).some((preset) => preset.id === remove.id)).toBe(false)
    expect(await getSelectionState(db)).toEqual({ activePresetId: keep.id })

    await deletePreset(keep.id, db)
    expect(await getSelectionState(db)).toEqual({ activePresetId: null })
  })

  it('restores starter figures transactionally', async () => {
    const db = createDatabase()
    await initializeDatabase(db)
    const custom = await saveFigure({ name: 'Custom', durationEightCounts: 2 }, db)
    const preset = await savePreset({ name: 'Custom only', figureIds: [custom.id] }, db)
    await applyPreset(preset.id, db)
    await restoreStarterFigures(db)
    expect(await listFigures(db)).toEqual(STARTER_FIGURES)
    expect((await listPresets(db)).some((candidate) => candidate.id === preset.id)).toBe(false)
    expect(await getSelectionState(db)).toEqual({ activePresetId: null })
  })

  it('does not silently restore figures after a deliberately empty saved library', async () => {
    const name = uniqueName()
    const first = new SalsaDatabase(name)
    openDatabases.push(first)
    await initializeDatabase(first)
    await first.figures.clear()
    first.close()

    const second = new SalsaDatabase(name)
    openDatabases.push(second)
    await initializeDatabase(second)
    expect(await listFigures(second)).toEqual([])
  })

  it('survives database close, reopen, and application reinitialization', async () => {
    const name = uniqueName()
    const first = new SalsaDatabase(name)
    openDatabases.push(first)
    await initializeDatabase(first)
    await saveFigure({ name: 'Sombrero', durationEightCounts: 2 }, first)
    const preset = await savePreset({ name: 'Starter pair', figureIds: STARTER_FIGURES.slice(0, 2).map((figure) => figure.id) }, first)
    await applyPreset(preset.id, first)
    await savePreferences({ bpm: 205, durationMs: null, rhythmPattern: 'metronome' }, first)
    first.close()

    const second = new SalsaDatabase(name)
    openDatabases.push(second)
    await initializeDatabase(second)
    expect((await listFigures(second)).some((figure) => figure.name === 'Sombrero')).toBe(true)
    expect((await listPresets(second)).some((preset) => preset.name === 'Starter pair')).toBe(true)
    expect(await getSelectionState(second)).toEqual({ activePresetId: preset.id })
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

  it('seeds All figures exactly once when upgrading an existing database', async () => {
    const name = uniqueName()
    const legacy = new Dexie(name)
    legacy.version(3).stores({
      figures: 'id, sortOrder, selected',
      settings: 'key',
      syncOperations: 'id, type, createdAt',
    })
    await legacy.table('figures').bulkPut(STARTER_FIGURES.slice(0, 2).map((figure, sortOrder) => ({ ...figure, sortOrder })))
    await legacy.table('settings').put({ key: 'session', value: DEFAULT_PREFERENCES })
    legacy.close()

    const upgraded = new SalsaDatabase(name)
    openDatabases.push(upgraded)
    await initializeDatabase(upgraded)
    expect(await listPresets(upgraded)).toEqual([{
      id: ALL_FIGURES_PRESET_ID,
      name: 'All figures',
      figureIds: STARTER_FIGURES.slice(0, 2).map((figure) => figure.id),
    }])
    await deletePreset(ALL_FIGURES_PRESET_ID, upgraded)
    upgraded.close()

    const reopened = new SalsaDatabase(name)
    openDatabases.push(reopened)
    await initializeDatabase(reopened)
    expect(await listPresets(reopened)).toEqual([])
  })

  it('coalesces offline changes into the latest practice-data and settings snapshots', async () => {
    const db = createDatabase()
    await initializeDatabase(db)
    const original = await getPracticeData(db)
    await enqueueLibrarySync(original.figures, db)
    await enqueuePracticeDataSync(original, db)
    await setFigureSelected(STARTER_FIGURES[0].id, false, db)
    const changed = await getPracticeData(db)
    await enqueuePracticeDataSync(changed, db)
    await enqueueSettingsSync(DEFAULT_PREFERENCES, db)
    await enqueueSettingsSync({ ...DEFAULT_PREFERENCES, bpm: 210 }, db)

    const operations = await listSyncOperations(db)
    expect(operations).toHaveLength(2)
    expect(operations.some((operation) => operation.type === 'library-replace')).toBe(false)
    expect(operations.find((operation) => operation.type === 'practice-data-replace')?.payload).toMatchObject(changed)
    expect(operations.find((operation) => operation.type === 'settings-replace')?.payload).toMatchObject({ bpm: 210 })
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
