import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { PracticeSessionController } from './audio'
import type { Figure, PracticeConfig, PracticeSnapshot, RhythmPattern } from './core'
import {
  DEFAULT_PREFERENCES,
  deleteFigure,
  getPreferences,
  initializeDatabase,
  listFigures,
  restoreStarterFigures,
  saveFigure,
  savePreferences,
  type SessionPreferences,
} from './data'
import { releasePracticeWakeLock, requestPracticeWakeLock } from './platform/wakeLock'
import { updateServiceWorker } from './pwa'
import { AcknowledgementsScreen, FigureLibraryScreen, PracticeScreen, SetupScreen } from './ui'

type Screen = 'setup' | 'library' | 'practice' | 'acknowledgements'

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export default function App() {
  const [screen, setScreen] = useState<Screen>('setup')
  const [figures, setFigures] = useState<Figure[]>([])
  const [preferences, setPreferences] = useState<SessionPreferences>(DEFAULT_PREFERENCES)
  const [snapshot, setSnapshot] = useState<PracticeSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState<string | null>(null)
  const [wakeWarning, setWakeWarning] = useState<string | null>(null)
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [updateAvailable, setUpdateAvailable] = useState(false)
  const controller = useRef<PracticeSessionController | null>(null)

  const selectedCount = useMemo(() => figures.filter((figure) => figure.selected).length, [figures])

  const reportError = useCallback((error: unknown) => {
    setMessage(error instanceof Error ? error.message : 'Something went wrong. Please try again.')
  }, [])

  const refreshFigures = useCallback(async () => {
    setFigures(await listFigures())
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        await initializeDatabase()
        const [storedFigures, storedPreferences] = await Promise.all([listFigures(), getPreferences()])
        if (!cancelled) {
          setFigures(storedFigures)
          setPreferences(storedPreferences)
        }
      } catch (error) {
        if (!cancelled) reportError(error)
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => { cancelled = true }
  }, [reportError])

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

  useEffect(() => () => {
    void releasePracticeWakeLock()
    void controller.current?.dispose()
  }, [])

  const updatePreferences = useCallback((next: SessionPreferences) => {
    setPreferences(next)
    void savePreferences(next).catch(reportError)
  }, [reportError])

  const config = useCallback((): PracticeConfig => ({
    bpm: preferences.bpm,
    sessionDurationMs: preferences.durationMs,
    figures,
    rhythmPattern: preferences.rhythmPattern,
    basicGapRange: [1, 3],
  }), [figures, preferences])

  const acquireWakeLock = useCallback(async () => {
    const result = await requestPracticeWakeLock()
    setWakeWarning(result === 'active' ? null : 'Keep this app visible. Your browser could not prevent the screen from locking; disable auto-lock if needed.')
  }, [])

  const createController = useCallback(() => new PracticeSessionController((nextSnapshot) => {
    setSnapshot(nextSnapshot)
    if (nextSnapshot.phase === 'completed') void releasePracticeWakeLock()
  }), [])

  const startPractice = async () => {
    if (selectedCount === 0) {
      setMessage('Select at least one figure before starting.')
      return
    }
    setMessage(null)
    setWakeWarning(null)
    setSnapshot(null)
    setScreen('practice')
    const nextController = createController()
    controller.current = nextController
    try {
      await nextController.start(config())
      await acquireWakeLock()
    } catch (error) {
      await nextController.dispose()
      controller.current = null
      setScreen('setup')
      reportError(error)
    }
  }

  const pausePractice = () => {
    controller.current?.pause('user')
    void releasePracticeWakeLock()
  }

  const resumePractice = async () => {
    try {
      await controller.current?.resume(config())
      await acquireWakeLock()
    } catch (error) {
      reportError(error)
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
    setScreen('setup')
  }

  const persistFigure = async (id: string | null, name: string, durationEightCounts: number): Promise<boolean> => {
    try {
      const existing = id ? figures.find((figure) => figure.id === id) : null
      await saveFigure({
        id: id ?? undefined,
        name,
        durationEightCounts,
        selected: existing?.selected,
        frequency: existing?.frequency,
      })
      await refreshFigures()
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
          selectedCount={selectedCount}
          totalCount={figures.length}
          canInstall={installPrompt !== null}
          onBpmChange={(bpm) => updatePreferences({ ...preferences, bpm })}
          onDurationChange={(durationMs) => updatePreferences({ ...preferences, durationMs })}
          onRhythmChange={(rhythmPattern: RhythmPattern) => updatePreferences({ ...preferences, rhythmPattern })}
          onOpenLibrary={() => setScreen('library')}
          onOpenAcknowledgements={() => setScreen('acknowledgements')}
          onInstall={() => {
            void installPrompt?.prompt().then(() => installPrompt.userChoice).finally(() => setInstallPrompt(null))
          }}
          onStart={() => { void startPractice() }}
        />
      )}

      {screen === 'library' && (
        <FigureLibraryScreen
          figures={figures}
          onBack={() => setScreen('setup')}
          onToggle={(figure, selected) => {
            void saveFigure({ ...figure, selected }).then(refreshFigures).catch(reportError)
          }}
          onSave={persistFigure}
          onDelete={(figure) => { void deleteFigure(figure.id).then(refreshFigures).catch(reportError) }}
          onRestore={() => { void restoreStarterFigures().then(refreshFigures).catch(reportError) }}
        />
      )}

      {screen === 'practice' && (
        <PracticeScreen
          snapshot={snapshot}
          bpm={preferences.bpm}
          durationMs={preferences.durationMs}
          wakeWarning={wakeWarning}
          onBpmChange={(bpm) => updatePreferences({ ...preferences, bpm })}
          onPause={pausePractice}
          onResume={() => { void resumePractice() }}
          onStop={stopPractice}
          onDone={() => { void finishPractice() }}
        />
      )}

      {screen === 'acknowledgements' && <AcknowledgementsScreen onBack={() => setScreen('setup')} />}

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
