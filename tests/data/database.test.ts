import { afterEach, describe, expect, it } from 'vitest'
import Dexie from 'dexie'
// @ts-expect-error Node's Blob is used because fake-indexeddb cannot clone jsdom's Blob implementation.
import { Blob as NodeBlob } from 'node:buffer'
import {
  ALL_FIGURES_PRESET_ID,
  ALL_SOLO_FIGURES_PRESET_ID,
  DEFAULT_PREFERENCES,
  MAX_SPEECH_CACHE_RECORDS,
  SOLO_STARTER_FIGURES,
  STARTER_FIGURES,
  SalsaDatabase,
  applyPreset,
  deleteFigure,
  deletePreset,
  enqueueLibrarySync,
  enqueuePracticeDataSync,
  getPreferences,
  getPracticeData,
  getPracticeMode,
  getSelectionState,
  getSpeechAudio,
  initializeDatabase,
  listFigures,
  listPresets,
  replacePracticeData,
  restoreStarterFigures,
  enqueueSettingsSync,
  listSyncOperations,
  putSpeechAudio,
  saveFigure,
  savePreset,
  savePreferences,
  savePracticeMode,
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
    expect(await listFigures('rueda', db)).toEqual(STARTER_FIGURES)
    expect(await listPresets('rueda', db)).toEqual([{
      id: ALL_FIGURES_PRESET_ID,
      name: 'All figures',
      figureIds: STARTER_FIGURES.map((figure) => figure.id),
      practiceMode: 'rueda',
    }])
    expect(await listFigures('solo', db)).toEqual(SOLO_STARTER_FIGURES)
    expect(await listPresets('solo', db)).toEqual([{
      id: ALL_SOLO_FIGURES_PRESET_ID,
      name: 'All figures',
      figureIds: SOLO_STARTER_FIGURES.map((figure) => figure.id),
      practiceMode: 'solo',
    }])
    expect(await getSelectionState('rueda', db)).toEqual({ activePresetId: null })
    expect(await getSelectionState('solo', db)).toEqual({ activePresetId: null })
    expect(await getPracticeMode(db)).toBe('rueda')
    expect(await getPreferences(db)).toEqual(DEFAULT_PREFERENCES)
  })

  it('supports create, update, selection, and deletion', async () => {
    const db = createDatabase()
    await initializeDatabase(db)
    const created = await saveFigure({ name: '  Setenta  ', durationEightCounts: 3 }, 'rueda', db)
    expect(created).toMatchObject({ name: 'Setenta', durationEightCounts: 3, selected: true, frequency: 'normal', practiceMode: 'rueda', spokenText: null, speechLocale: 'es-ES' })

    await saveFigure({ ...created, selected: false, durationEightCounts: 4, spokenText: 'Setenta nueva', speechLocale: 'sr-Latn-RS' }, 'rueda', db)
    expect((await listFigures('rueda', db)).find((figure) => figure.id === created.id)).toMatchObject({ selected: false, durationEightCounts: 4, spokenText: 'Setenta nueva', speechLocale: 'sr-Latn-RS' })
    await saveFigure({ ...created, spokenText: null }, 'rueda', db)
    expect((await listFigures('rueda', db)).find((figure) => figure.id === created.id)?.spokenText).toBeNull()
    await deleteFigure(created.id, 'rueda', db)
    expect((await listFigures('rueda', db)).some((figure) => figure.id === created.id)).toBe(false)
  })

  it('validates names and durations', async () => {
    const db = createDatabase()
    await initializeDatabase(db)
    await expect(saveFigure({ name: ' ', durationEightCounts: 1 }, 'rueda', db)).rejects.toThrow('must not be blank')
    await expect(saveFigure({ name: 'Setenta', durationEightCounts: 17 }, 'rueda', db)).rejects.toThrow('between 1 and 16')
  })

  it('creates presets with unique names while allowing identical figure combinations', async () => {
    const db = createDatabase()
    await initializeDatabase(db)
    const figureIds = STARTER_FIGURES.slice(0, 2).map((figure) => figure.id)
    const first = await savePreset({ name: '  Beginner  ', figureIds }, 'rueda', db)
    const second = await savePreset({ name: 'Same moves', figureIds }, 'rueda', db)

    expect(first).toMatchObject({ name: 'Beginner', figureIds })
    expect(second.figureIds).toEqual(figureIds)
    await expect(savePreset({ name: 'beginner', figureIds: [STARTER_FIGURES[2].id] }, 'rueda', db)).rejects.toThrow('unique')
    await expect(savePreset({ name: 'Empty', figureIds: [] }, 'rueda', db)).rejects.toThrow('at least one')

    const soloPreset = await savePreset({ name: 'Beginner', figureIds: [SOLO_STARTER_FIGURES[0].id] }, 'solo', db)
    expect(soloPreset.practiceMode).toBe('solo')
  })

  it('applies a preset and clears its identity after manual selection', async () => {
    const db = createDatabase()
    await initializeDatabase(db)
    const preset = await savePreset({ name: 'Small set', figureIds: STARTER_FIGURES.slice(0, 2).map((figure) => figure.id) }, 'rueda', db)
    await applyPreset(preset.id, 'rueda', db)

    expect((await listFigures('rueda', db)).filter((figure) => figure.selected).map((figure) => figure.id)).toEqual(preset.figureIds)
    expect(await getSelectionState('rueda', db)).toEqual({ activePresetId: preset.id })

    await setFigureSelected(STARTER_FIGURES[2].id, true, 'rueda', db)
    expect(await getSelectionState('rueda', db)).toEqual({ activePresetId: null })
    expect((await listPresets('rueda', db)).find((candidate) => candidate.id === preset.id)?.figureIds).toEqual(preset.figureIds)
  })

  it('prunes deleted figures from presets and removes presets left empty', async () => {
    const db = createDatabase()
    await initializeDatabase(db)
    const keep = await savePreset({ name: 'Keep one', figureIds: STARTER_FIGURES.slice(0, 2).map((figure) => figure.id) }, 'rueda', db)
    const remove = await savePreset({ name: 'Remove me', figureIds: [STARTER_FIGURES[0].id] }, 'rueda', db)
    await applyPreset(keep.id, 'rueda', db)
    await deleteFigure(STARTER_FIGURES[0].id, 'rueda', db)

    expect((await listPresets('rueda', db)).find((preset) => preset.id === keep.id)?.figureIds).toEqual([STARTER_FIGURES[1].id])
    expect((await listPresets('rueda', db)).some((preset) => preset.id === remove.id)).toBe(false)
    expect(await getSelectionState('rueda', db)).toEqual({ activePresetId: keep.id })

    await deletePreset(keep.id, 'rueda', db)
    expect(await getSelectionState('rueda', db)).toEqual({ activePresetId: null })
  })

  it('restores starter figures transactionally', async () => {
    const db = createDatabase()
    await initializeDatabase(db)
    const custom = await saveFigure({ name: 'Custom', durationEightCounts: 2 }, 'rueda', db)
    const preset = await savePreset({ name: 'Custom only', figureIds: [custom.id] }, 'rueda', db)
    await applyPreset(preset.id, 'rueda', db)
    await restoreStarterFigures('rueda', db)
    expect(await listFigures('rueda', db)).toEqual(STARTER_FIGURES)
    expect((await listPresets('rueda', db)).some((candidate) => candidate.id === preset.id)).toBe(false)
    expect(await getSelectionState('rueda', db)).toEqual({ activePresetId: null })
    expect(await listFigures('solo', db)).toEqual(SOLO_STARTER_FIGURES)
  })

  it('rejects cross-mode data instead of moving figures between libraries', async () => {
    const db = createDatabase()
    await initializeDatabase(db)
    const snapshot = await getPracticeData(db)
    snapshot.solo.figures = [{ ...STARTER_FIGURES[0] }]

    await expect(replacePracticeData(snapshot, db)).rejects.toThrow('remain within its practice type')
    expect(await listFigures('rueda', db)).toEqual(STARTER_FIGURES)
    expect(await listFigures('solo', db)).toEqual(SOLO_STARTER_FIGURES)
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
    expect(await listFigures('rueda', second)).toEqual([])
  })

  it('survives database close, reopen, and application reinitialization', async () => {
    const name = uniqueName()
    const first = new SalsaDatabase(name)
    openDatabases.push(first)
    await initializeDatabase(first)
    await saveFigure({ name: 'Sombrero', durationEightCounts: 2 }, 'rueda', first)
    const preset = await savePreset({ name: 'Starter pair', figureIds: STARTER_FIGURES.slice(0, 2).map((figure) => figure.id) }, 'rueda', first)
    await applyPreset(preset.id, 'rueda', first)
    await savePracticeMode('solo', first)
    await savePreferences({ bpm: 205, durationMs: null, rhythmPattern: 'metronome', spokenCallsEnabled: false }, first)
    first.close()

    const second = new SalsaDatabase(name)
    openDatabases.push(second)
    await initializeDatabase(second)
    expect((await listFigures('rueda', second)).some((figure) => figure.name === 'Sombrero')).toBe(true)
    expect((await listPresets('rueda', second)).some((preset) => preset.name === 'Starter pair')).toBe(true)
    expect(await getSelectionState('rueda', second)).toEqual({ activePresetId: preset.id })
    expect(await getPracticeMode(second)).toBe('solo')
    expect(await getPreferences(second)).toEqual({ bpm: 205, durationMs: null, rhythmPattern: 'metronome', spokenCallsEnabled: false })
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
      spokenCallsEnabled: true,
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
    await legacy.table('figures').bulkPut(STARTER_FIGURES.slice(0, 2).map((figure, sortOrder) => ({
      id: figure.id,
      name: figure.name,
      durationEightCounts: figure.durationEightCounts,
      selected: figure.selected,
      frequency: figure.frequency,
      sortOrder,
    })))
    await legacy.table('settings').put({ key: 'session', value: DEFAULT_PREFERENCES })
    legacy.close()

    const upgraded = new SalsaDatabase(name)
    openDatabases.push(upgraded)
    await initializeDatabase(upgraded)
    expect(await listPresets('rueda', upgraded)).toEqual([{
      id: ALL_FIGURES_PRESET_ID,
      name: 'All figures',
      figureIds: STARTER_FIGURES.slice(0, 2).map((figure) => figure.id),
      practiceMode: 'rueda',
    }])
    expect(await listFigures('solo', upgraded)).toEqual(SOLO_STARTER_FIGURES)
    await deletePreset(ALL_FIGURES_PRESET_ID, 'rueda', upgraded)
    upgraded.close()

    const reopened = new SalsaDatabase(name)
    openDatabases.push(reopened)
    await initializeDatabase(reopened)
    expect(await listPresets('rueda', reopened)).toEqual([])
  })

  it('coalesces offline changes into the latest practice-data and settings snapshots', async () => {
    const db = createDatabase()
    await initializeDatabase(db)
    const original = await getPracticeData(db)
    await enqueueLibrarySync(original.rueda.figures, db)
    await enqueuePracticeDataSync(original, db)
    await setFigureSelected(STARTER_FIGURES[0].id, false, 'rueda', db)
    const changed = await getPracticeData(db)
    await enqueuePracticeDataSync(changed, db)
    await enqueueSettingsSync(DEFAULT_PREFERENCES, db)
    await enqueueSettingsSync({ ...DEFAULT_PREFERENCES, bpm: 210 }, db)

    const operations = await listSyncOperations(db)
    expect(operations).toHaveLength(2)
    expect(operations.some((operation) => operation.type === 'library-replace')).toBe(false)
    expect(operations.find((operation) => operation.type === 'practice-modes-replace')?.payload).toMatchObject(changed)
    expect(operations.find((operation) => operation.type === 'settings-replace')?.payload).toMatchObject({ bpm: 210 })
  })

  it('migrates safe pronunciation defaults without changing figure libraries', async () => {
    const name = uniqueName()
    const legacy = new Dexie(name)
    legacy.version(5).stores({
      figures: 'id, sortOrder, selected',
      presets: 'id, sortOrder, &normalizedName',
      soloFigures: 'id, sortOrder, selected',
      soloPresets: 'id, sortOrder, &normalizedName',
      settings: 'key',
      syncOperations: 'id, type, createdAt',
    })
    await legacy.table('figures').put({
      id: 'legacy-rueda', name: 'Custom', durationEightCounts: 1, selected: true, frequency: 'normal', practiceMode: 'rueda', sortOrder: 0,
    })
    await legacy.table('soloFigures').bulkPut([
      { id: 'starter-solo-echo', name: 'Echo', durationEightCounts: 2, selected: true, frequency: 'normal', practiceMode: 'solo', sortOrder: 0 },
      { id: 'legacy-solo', name: 'Custom solo', durationEightCounts: 2, selected: true, frequency: 'normal', practiceMode: 'solo', sortOrder: 1 },
    ])
    await legacy.table('settings').bulkPut([
      { key: 'session', value: { bpm: 180, durationMs: 600_000, rhythmPattern: 'metronome' } },
      { key: 'figure-selection', value: { activePresetId: null } },
      { key: 'solo-figure-selection', value: { activePresetId: null } },
      { key: 'practice-mode', value: 'solo' },
    ])
    legacy.close()

    const upgraded = new SalsaDatabase(name)
    openDatabases.push(upgraded)
    await initializeDatabase(upgraded)
    expect(await listFigures('rueda', upgraded)).toEqual([expect.objectContaining({
      id: 'legacy-rueda', spokenText: null, speechLocale: 'es-ES',
    })])
    expect(await listFigures('solo', upgraded)).toEqual([
      expect.objectContaining({ id: 'starter-solo-echo', speechLocale: 'en-US' }),
      expect.objectContaining({ id: 'legacy-solo', speechLocale: 'es-ES' }),
    ])
    expect(await getPracticeMode(upgraded)).toBe('solo')
    expect(await getPreferences(upgraded)).toMatchObject({ spokenCallsEnabled: true })
  })

  it('stores MP3 speech clips and evicts the least recently used records', async () => {
    const db = createDatabase()
    await initializeDatabase(db)
    const records = Array.from({ length: MAX_SPEECH_CACHE_RECORDS }, (_, index) => ({
      key: `clip-${index}`,
      blob: new NodeBlob([Uint8Array.of(index % 255)], { type: 'audio/mpeg' }) as unknown as Blob,
      mimeType: 'audio/mpeg',
      byteLength: 1,
      lastUsedAt: index,
    }))
    await db.speechAudio.bulkPut(records)
    await putSpeechAudio({
      key: 'newest',
      blob: new NodeBlob([Uint8Array.of(1)], { type: 'audio/mpeg' }) as unknown as Blob,
      mimeType: 'audio/mpeg',
      byteLength: 1,
      lastUsedAt: MAX_SPEECH_CACHE_RECORDS + 1,
    }, db)

    expect(await db.speechAudio.count()).toBe(MAX_SPEECH_CACHE_RECORDS)
    expect(await getSpeechAudio('clip-0', db)).toBeNull()
    expect(new Uint8Array((await (await getSpeechAudio('newest', db))!.blob.arrayBuffer()))).toEqual(Uint8Array.of(1))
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
