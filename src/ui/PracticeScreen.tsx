import type { PracticeMode, PracticeSnapshot } from '../core'

interface Props {
  snapshot: PracticeSnapshot | null
  practiceMode: PracticeMode
  bpm: number
  durationMs: number | null
  wakeWarning: string | null
  onBpmChange: (bpm: number) => void
  onPause: () => void
  onResume: () => void
  onStop: () => void
  onDone: () => void
}

export function PracticeScreen({ snapshot, practiceMode, bpm, durationMs, wakeWarning, onBpmChange, onPause, onResume, onStop, onDone }: Props) {
  const phase = snapshot?.phase ?? 'idle'
  const actionName = actionLabel(snapshot)
  const remaining = durationMs === null ? null : Math.max(0, durationMs - (snapshot?.activeElapsedMs ?? 0))

  return (
    <main className="screen practice-screen">
      <div className="practice-status">
        <p className="eyebrow">{practiceMode === 'rueda' ? 'Rueda' : 'Solo'} · {remaining === null ? 'Open session' : formatTime(remaining)}</p>
        <h1>{actionName}</h1>
        <div className="count" aria-live="polite" aria-label={snapshot?.count ? `Count ${snapshot.count}` : undefined}>
          {snapshot?.count ?? '—'}
        </div>

        {snapshot?.calledFigure && (
          <aside className="upcoming" aria-live="assertive">
            <span>Next</span>
            <strong>{snapshot.calledFigure.name}</strong>
          </aside>
        )}

        {wakeWarning && <p className="warning-banner">{wakeWarning}</p>}

        {phase === 'paused' && (
          <section className="paused-tempo">
            <div><span>Tempo</span><strong>{bpm} BPM</strong></div>
            <input
              aria-label="Paused tempo in beats per minute"
              type="range"
              min="80"
              max="240"
              value={bpm}
              onChange={(event) => onBpmChange(Number(event.target.value))}
            />
          </section>
        )}
      </div>

      <div className="practice-actions">
        {phase === 'completed' ? (
          <button className="primary-button" type="button" onClick={onDone}>Done</button>
        ) : phase === 'paused' ? (
          <>
            <button className="primary-button" type="button" onClick={onResume}>Resume</button>
            <button className="secondary-button" type="button" onClick={onStop}>End</button>
          </>
        ) : (
          <>
            <button className="primary-button" type="button" onClick={onPause} disabled={phase === 'idle'}>Pause</button>
            <button className="secondary-button" type="button" onClick={onStop}>End</button>
          </>
        )}
      </div>
    </main>
  )
}

function actionLabel(snapshot: PracticeSnapshot | null): string {
  if (!snapshot) return 'Preparing audio'
  if (snapshot.action?.type === 'count-in') return 'Get ready'
  if (snapshot.action?.type === 'basic') return 'Basic'
  if (snapshot.action?.type === 'figure') return snapshot.action.figure.name
  if (snapshot.phase === 'paused') return 'Paused'
  if (snapshot.phase === 'completed') return 'Session complete'
  return 'Preparing audio'
}

function formatTime(milliseconds: number): string {
  const totalSeconds = Math.ceil(milliseconds / 1_000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = String(totalSeconds % 60).padStart(2, '0')
  return `${minutes}:${seconds}`
}
