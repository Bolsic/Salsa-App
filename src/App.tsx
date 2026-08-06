import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { PracticeSessionController } from './audio'
import {
  accountBackendConfigurationError,
  accountBackendConfigured,
  CloudSyncService,
  sendPasswordReset,
  signInWithPassword,
  signOut,
  signUpWithPassword,
  supabase,
  updatePassword,
  type SyncStatus,
} from './auth'
import type { Figure, PracticeConfig, PracticeMode, PracticeSnapshot, RhythmPattern, SpeechLocale } from './core'
import {
  DEFAULT_PREFERENCES,
  DEFAULT_PRACTICE_MODE,
  applyPreset,
  database,
  deleteFigure,
  deletePreset,
  getPracticeData,
  getPracticeMode,
  getPreferences,
  initializeDatabase,
  restoreStarterFigures,
  saveFigure,
  savePreset,
  savePreferences,
  savePracticeMode,
  SalsaDatabase,
  setFigureSelected,
  type PracticeDataSnapshot,
  type SessionPreferences,
} from './data'
import { releasePracticeWakeLock, requestPracticeWakeLock } from './platform/wakeLock'
import { updateServiceWorker } from './pwa'
import { SpeechAudioRepository } from './speech'
import { AccountScreen, AcknowledgementsScreen, ChooseFiguresScreen, PracticeScreen, SetupScreen } from './ui'

type Screen = 'setup' | 'chooser' | 'practice' | 'acknowledgements' | 'account'

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('setup')
  const [practiceData, setPracticeData] = useState<PracticeDataSnapshot>(() => emptyPracticeData())
  const [practiceMode, setPracticeMode] = useState<PracticeMode>(DEFAULT_PRACTICE_MODE)
  const [preferences, setPreferences] = useState<SessionPreferences>(DEFAULT_PREFERENCES)
  const [snapshot, setSnapshot] = useState<PracticeSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState<string | null>(null)
  const [wakeWarning, setWakeWarning] = useState<string | null>(null)
  const [unavailableSpeechFigureIds, setUnavailableSpeechFigureIds] = useState<string[]>([])
  const [preparingPractice, setPreparingPractice] = useState(false)
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [updateAvailable, setUpdateAvailable] = useState(false)
  const [authReady, setAuthReady] = useState(() => supabase === null)
  const [user, setUser] = useState<User | null>(null)
  const [recoveryMode, setRecoveryMode] = useState(() => new URLSearchParams(window.location.search).has('reset-password'))
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle')
  const [syncMessage, setSyncMessage] = useState<string | null>(null)
  const controller = useRef<PracticeSessionController | null>(null)
  const activeDatabase = useRef<SalsaDatabase>(database)
  const activeSync = useRef<CloudSyncService | null>(null)
  const speechRepository = useRef<SpeechAudioRepository | null>(null)

  const { figures, presets, selection } = practiceData[practiceMode]
  const selectedCount = useMemo(() => figures.filter((figure) => figure.selected).length, [figures])
  const activePresetName = useMemo(
    () => presets.find((preset) => preset.id === selection.activePresetId)?.name ?? null,
    [presets, selection.activePresetId],
  )
  const userId = user?.id ?? null

  const reportError = useCallback((error: unknown) => {
    setMessage(error instanceof Error ? error.message : 'Something went wrong. Please try again.')
  }, [])

  const refreshPracticeData = useCallback(async (db = activeDatabase.current) => {
    const next = await getPracticeData(db)
    setPracticeData(next)
    return next
  }, [])

  useEffect(() => {
    if (!supabase) return
    let cancelled = false
    void supabase.auth.getSession().then(({ data, error }) => {
      if (cancelled) return
      if (error) reportError(error)
      setUser(data.session?.user ?? null)
      setAuthReady(true)
    })
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (cancelled) return
      setUser(session?.user ?? null)
      setAuthReady(true)
      if (event === 'PASSWORD_RECOVERY') {
        setRecoveryMode(true)
        setScreen('account')
      }
    })
    return () => {
      cancelled = true
      subscription.unsubscribe()
    }
  }, [reportError])

  useEffect(() => {
    if (!authReady) return
    let cancelled = false
    const db = userId ? new SalsaDatabase(`salsa-practice-caller-account-${userId}`) : database
    queueMicrotask(() => {
      if (!cancelled) {
        setLoading(true)
        setSyncMessage(null)
        if (!userId) setSyncStatus('idle')
      }
    })

    void (async () => {
      try {
        await initializeDatabase(database)
        if (db !== database) await initializeDatabase(db)
        const sync = userId && supabase
          ? new CloudSyncService(supabase, userId, db, (status, detail) => {
            if (!cancelled) {
              setSyncStatus(status)
              setSyncMessage(detail ?? null)
            }
          })
          : null
        activeDatabase.current = db
        activeSync.current = sync
        speechRepository.current = new SpeechAudioRepository(db, supabase, userId)
        if (sync) {
          try {
            await sync.initialize(database)
          } catch {
            // The account's isolated local cache remains usable when cloud sync fails.
          }
        }
        const [storedPracticeData, storedPreferences, storedPracticeMode] = await Promise.all([
          getPracticeData(db),
          getPreferences(db),
          getPracticeMode(db),
        ])
        if (!cancelled) {
          setPracticeData(storedPracticeData)
          setPreferences(storedPreferences)
          setPracticeMode(storedPracticeMode)
        }
      } catch (error) {
        if (!cancelled) reportError(error)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
      if (activeDatabase.current === db) {
        activeDatabase.current = database
        activeSync.current = null
        speechRepository.current = null
      }
      if (db !== database) db.close()
    }
  }, [authReady, reportError, userId])

  useEffect(() => {
    const handleInstall = (event: Event) => {
      event.preventDefault()
      setInstallPrompt(event as BeforeInstallPromptEvent)
    }
    const handleInstalled = () => setInstallPrompt(null)
    const handleUpdate = () => setUpdateAvailable(true)
    const handleOffline = () => setMessage('Ready to practice offline.')
    window.addEventListener('beforeinstallprompt', handleInstall)
    window.addEventListener('appinstalled', handleInstalled)
    window.addEventListener('salsa-pwa-update', handleUpdate)
    window.addEventListener('salsa-pwa-offline-ready', handleOffline)
    return () => {
      window.removeEventListener('beforeinstallprompt', handleInstall)
      window.removeEventListener('appinstalled', handleInstalled)
      window.removeEventListener('salsa-pwa-update', handleUpdate)
      window.removeEventListener('salsa-pwa-offline-ready', handleOffline)
    }
  }, [])

  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => setMessage(null), 4_000)
    return () => window.clearTimeout(timer)
  }, [message])

  const pauseForBackground = useCallback(() => {
    controller.current?.pause('background')
    void releasePracticeWakeLock()
  }, [])

  useEffect(() => {
    const handleVisibility = () => { if (document.visibilityState === 'hidden') pauseForBackground() }
    document.addEventListener('visibilitychange', handleVisibility)
    window.addEventListener('pagehide', pauseForBackground)
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility)
      window.removeEventListener('pagehide', pauseForBackground)
    }
  }, [pauseForBackground])

  useEffect(() => {
    const synchronize = () => {
      const sync = activeSync.current
      const db = activeDatabase.current
      if (!sync) return
      void sync.refreshFromCloud().then(async () => {
        const [nextPracticeData, nextPreferences, nextPracticeMode] = await Promise.all([
          getPracticeData(db),
          getPreferences(db),
          getPracticeMode(db),
        ])
        setPracticeData(nextPracticeData)
        setPreferences(nextPreferences)
        setPracticeMode(nextPracticeMode)
      }).catch(reportError)
    }
    const syncWhenVisible = () => { if (document.visibilityState === 'visible') synchronize() }
    window.addEventListener('online', synchronize)
    document.addEventListener('visibilitychange', syncWhenVisible)
    return () => {
      window.removeEventListener('online', synchronize)
      document.removeEventListener('visibilitychange', syncWhenVisible)
    }
  }, [reportError])

  useEffect(() => () => {
    void releasePracticeWakeLock()
    void controller.current?.dispose()
  }, [])

  const updatePreferences = useCallback((next: SessionPreferences) => {
    setPreferences(next)
    const db = activeDatabase.current
    void savePreferences(next, db)
      .then(() => activeSync.current?.queueSettings(next))
      .catch(reportError)
  }, [reportError])

  const updatePracticeMode = useCallback((next: PracticeMode) => {
    setPracticeMode(next)
    const db = activeDatabase.current
    void savePracticeMode(next, db)
      .then(() => activeSync.current?.queuePracticeMode(next))
      .catch(reportError)
  }, [reportError])

  const config = useCallback((): PracticeConfig => ({
    bpm: preferences.bpm,
    sessionDurationMs: preferences.durationMs,
    figures,
    practiceMode,
    rhythmPattern: preferences.rhythmPattern,
    basicGapRange: [1, 3],
    spokenCallsEnabled: preferences.spokenCallsEnabled && supabase !== null,
  }), [figures, practiceMode, preferences])

  const acquireWakeLock = useCallback(async () => {
    const result = await requestPracticeWakeLock()
    setWakeWarning(result === 'active' ? null : 'Keep this app visible. Your browser could not prevent the screen from locking; disable auto-lock if needed.')
  }, [])

  const createController = useCallback(() => new PracticeSessionController(
    (nextSnapshot) => {
      setSnapshot(nextSnapshot)
      if (nextSnapshot.phase === 'completed') void releasePracticeWakeLock()
    },
    speechRepository.current,
  ), [])

  const startPractice = async () => {
    if (selectedCount === 0) {
      setMessage('Select at least one figure before starting.')
      return
    }
    setMessage(null)
    setWakeWarning(null)
    setUnavailableSpeechFigureIds([])
    setPreparingPractice(true)
    setSnapshot(null)
    setScreen('practice')
    const nextController = createController()
    controller.current = nextController
    try {
      const preparation = await nextController.start(config())
      setPreparingPractice(false)
      if (!preparation.started) return
      setUnavailableSpeechFigureIds(preparation.unavailableFigureIds)
      await acquireWakeLock()
    } catch (error) {
      await nextController.dispose()
      controller.current = null
      setPreparingPractice(false)
      setScreen('setup')
      reportError(error)
    }
  }

  const pausePractice = () => {
    controller.current?.pause('user')
    void releasePracticeWakeLock()
  }

  const resumePractice = async () => {
    setPreparingPractice(true)
    try {
      const preparation = await controller.current?.resume(config())
      if (!preparation?.started) return
      setUnavailableSpeechFigureIds(preparation.unavailableFigureIds)
      await acquireWakeLock()
    } catch (error) {
      reportError(error)
    } finally {
      setPreparingPractice(false)
    }
  }

  const stopPractice = () => {
    controller.current?.stop()
    void releasePracticeWakeLock()
  }

  const finishPractice = async () => {
    await controller.current?.dispose()
    controller.current = null
    setSnapshot(null)
    setWakeWarning(null)
    setUnavailableSpeechFigureIds([])
    setPreparingPractice(false)
    setScreen('setup')
  }

  const refreshAndSyncPracticeData = async (db = activeDatabase.current): Promise<PracticeDataSnapshot> => {
    const next = await refreshPracticeData(db)
    await activeSync.current?.queuePracticeData(next)
    return next
  }

  const persistFigure = async (
    id: string | null,
    name: string,
    durationEightCounts: number,
    spokenText: string | null,
    speechLocale: SpeechLocale,
  ): Promise<boolean> => {
    try {
      const db = activeDatabase.current
      const existing = id ? figures.find((figure) => figure.id === id) : null
      const speech = userId
        ? { spokenText, speechLocale }
        : { spokenText: existing?.spokenText ?? null, speechLocale: existing?.speechLocale ?? 'es-ES' as const }
      const savedFigure = await saveFigure({
        id: id ?? undefined,
        name,
        durationEightCounts,
        selected: existing?.selected,
        frequency: existing?.frequency,
        ...speech,
      }, practiceMode, db)
      await refreshAndSyncPracticeData(db)
      if (userId && preferences.spokenCallsEnabled) {
        const warming = new AbortController()
        void speechRepository.current?.getPrompt(savedFigure, warming.signal).catch(() => null)
      }
      return true
    } catch (error) {
      reportError(error)
      return false
    }
  }

  const previewFigure = async (
    preview: Pick<Figure, 'id' | 'name' | 'spokenText' | 'speechLocale' | 'practiceMode'>,
  ): Promise<boolean> => {
    const repository = speechRepository.current
    if (!repository || !userId) return false
    const context = new AudioContext({ latencyHint: 'interactive' })
    const controller = new AbortController()
    try {
      if (context.state !== 'running') await context.resume()
      const clip = await repository.getPrompt({
        ...preview,
        durationEightCounts: 1,
        selected: false,
        frequency: 'normal',
      }, controller.signal)
      if (!clip) return false
      const buffer = await context.decodeAudioData(clip.bytes.slice(0))
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(context.destination)
      await new Promise<void>((resolve) => {
        source.addEventListener('ended', () => resolve(), { once: true })
        source.start()
      })
      return true
    } catch {
      return false
    } finally {
      controller.abort()
      if (context.state !== 'closed') await context.close()
    }
  }

  const persistPreset = async (id: string | null, name: string, figureIds: string[]): Promise<boolean> => {
    try {
      const db = activeDatabase.current
      const wasActive = id !== null && selection.activePresetId === id
      const preset = await savePreset({ id: id ?? undefined, name, figureIds }, practiceMode, db)
      if (wasActive) await applyPreset(preset.id, practiceMode, db)
      await refreshAndSyncPracticeData(db)
      return true
    } catch (error) {
      reportError(error)
      return false
    }
  }

  if (loading) {
    return <main className="screen loading-screen"><div className="loader" /><p>Loading your practice library…</p></main>
  }

  return (
    <div className="app-shell">
      {screen === 'setup' && (
        <SetupScreen
          preferences={preferences}
          practiceMode={practiceMode}
          selectedCount={selectedCount}
          totalCount={figures.length}
          activePresetName={activePresetName}
          canInstall={installPrompt !== null}
          accountLabel={user?.email ? 'Account' : 'Sign in (optional)'}
          speechConfigured={supabase !== null}
          onBpmChange={(bpm) => updatePreferences({ ...preferences, bpm })}
          onDurationChange={(durationMs) => updatePreferences({ ...preferences, durationMs })}
          onRhythmChange={(rhythmPattern: RhythmPattern) => updatePreferences({ ...preferences, rhythmPattern })}
          onSpokenCallsChange={(spokenCallsEnabled) => updatePreferences({ ...preferences, spokenCallsEnabled })}
          onPracticeModeChange={updatePracticeMode}
          onOpenChooser={() => setScreen('chooser')}
          onOpenAcknowledgements={() => setScreen('acknowledgements')}
          onOpenAccount={() => setScreen('account')}
          onInstall={() => {
            void installPrompt?.prompt().then(() => installPrompt.userChoice).finally(() => setInstallPrompt(null))
          }}
          onStart={() => { void startPractice() }}
        />
      )}

      {screen === 'chooser' && (
        <ChooseFiguresScreen
          figures={figures}
          presets={presets}
          practiceMode={practiceMode}
          activePresetId={selection.activePresetId}
          signedIn={user !== null}
          onDone={() => setScreen('setup')}
          onToggle={(figure, selected) => {
            const db = activeDatabase.current
            void setFigureSelected(figure.id, selected, practiceMode, db)
              .then(() => refreshAndSyncPracticeData(db))
              .catch(reportError)
          }}
          onSaveFigure={persistFigure}
          onPreviewFigure={previewFigure}
          onDeleteFigure={(figure) => {
            const db = activeDatabase.current
            void deleteFigure(figure.id, practiceMode, db).then(() => refreshAndSyncPracticeData(db)).catch(reportError)
          }}
          onRestore={() => {
            const db = activeDatabase.current
            void restoreStarterFigures(practiceMode, db).then(() => refreshAndSyncPracticeData(db)).catch(reportError)
          }}
          onApplyPreset={(preset) => {
            const db = activeDatabase.current
            void applyPreset(preset.id, practiceMode, db).then(() => refreshAndSyncPracticeData(db)).catch(reportError)
          }}
          onSavePreset={persistPreset}
          onDeletePreset={(preset) => {
            const db = activeDatabase.current
            void deletePreset(preset.id, practiceMode, db).then(() => refreshAndSyncPracticeData(db)).catch(reportError)
          }}
        />
      )}

      {screen === 'practice' && (
        <PracticeScreen
          snapshot={snapshot}
          practiceMode={practiceMode}
          bpm={preferences.bpm}
          durationMs={preferences.durationMs}
          wakeWarning={wakeWarning}
          spokenCallsEnabled={preferences.spokenCallsEnabled && supabase !== null}
          unavailableSpeechFigureIds={unavailableSpeechFigureIds}
          speechWarning={speechFallbackMessage(unavailableSpeechFigureIds.length)}
          preparing={preparingPractice}
          onBpmChange={(bpm) => updatePreferences({ ...preferences, bpm })}
          onPause={pausePractice}
          onResume={() => { void resumePractice() }}
          onStop={stopPractice}
          onDone={() => { void finishPractice() }}
        />
      )}

      {screen === 'acknowledgements' && <AcknowledgementsScreen onBack={() => setScreen('setup')} />}

      {screen === 'account' && (
        <AccountScreen
          configured={accountBackendConfigured && supabase !== null}
          configurationError={accountBackendConfigurationError}
          userEmail={user?.email ?? null}
          syncStatus={syncStatus}
          syncMessage={syncMessage}
          recoveryMode={recoveryMode}
          onBack={() => setScreen('setup')}
          onSignIn={signInWithPassword}
          onSignUp={signUpWithPassword}
          onResetRequest={sendPasswordReset}
          onPasswordUpdate={async (password) => { await updatePassword(password); setRecoveryMode(false) }}
          onSignOut={async () => { await signOut(); setScreen('setup') }}
          onSync={async () => {
            const sync = activeSync.current
            if (!sync) return
            await sync.refreshFromCloud()
            const db = activeDatabase.current
            const [nextPracticeData, nextPreferences, nextPracticeMode] = await Promise.all([
              getPracticeData(db),
              getPreferences(db),
              getPracticeMode(db),
            ])
            setPracticeData(nextPracticeData)
            setPreferences(nextPreferences)
            setPracticeMode(nextPracticeMode)
          }}
        />
      )}

      {message && (
        <div className="snackbar" role="status">
          <span>{message}</span>
          <button type="button" onClick={() => setMessage(null)} aria-label="Dismiss message">×</button>
        </div>
      )}

      {updateAvailable && snapshot?.phase !== 'count-in' && snapshot?.phase !== 'basic' && snapshot?.phase !== 'figure' && (
        <div className="update-banner" role="status">
          <span>A new version is ready.</span>
          <button type="button" onClick={() => { void updateServiceWorker(true) }}>Update</button>
        </div>
      )}
    </div>
  )
}

function emptyPracticeData(): PracticeDataSnapshot {
  return {
    rueda: { figures: [], presets: [], selection: { activePresetId: null } },
    solo: { figures: [], presets: [], selection: { activePresetId: null } },
  }
}

function speechFallbackMessage(unavailableCount: number): string | null {
  if (unavailableCount === 0) return null
  return `${unavailableCount} spoken call${unavailableCount === 1 ? ' could' : 's could'} not be prepared for this tempo. Cue sounds will be used.`
}
