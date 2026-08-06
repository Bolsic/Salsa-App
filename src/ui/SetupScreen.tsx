import type { PracticeMode, RhythmPattern } from '../core'
import type { SessionPreferences } from '../data'

const DURATIONS: readonly [number | null, string][] = [
  [5 * 60_000, '5 min'],
  [10 * 60_000, '10 min'],
  [15 * 60_000, '15 min'],
  [30 * 60_000, '30 min'],
  [null, 'Open'],
]

interface SetupScreenProps {
  preferences: SessionPreferences
  practiceMode: PracticeMode
  selectedCount: number
  totalCount: number
  activePresetName: string | null
  canInstall: boolean
  accountLabel: string
  speechConfigured: boolean
  onBpmChange: (bpm: number) => void
  onDurationChange: (duration: number | null) => void
  onRhythmChange: (pattern: RhythmPattern) => void
  onSpokenCallsChange: (enabled: boolean) => void
  onPracticeModeChange: (mode: PracticeMode) => void
  onOpenChooser: () => void
  onOpenAcknowledgements: () => void
  onOpenAccount: () => void
  onInstall: () => void
  onStart: () => void
}

export function SetupScreen(props: SetupScreenProps) {
  const spokenCallsActive = props.speechConfigured && props.preferences.spokenCallsEnabled
  return (
    <main className="screen setup-screen">
      <header className="hero">
        <div className="app-mark" aria-hidden="true">1·2·3</div>
        <div>
          <p className="eyebrow">Cuban salsa training</p>
          <h1>Salsa Practice Caller</h1>
        </div>
      </header>
      <p className="intro">Set the rhythm, pick your figures, and let the caller guide your practice.</p>

      <section className="setting-card" aria-labelledby="practice-type-heading">
        <h2 id="practice-type-heading">Practice type</h2>
        <div className="segmented two-options">
          {([['rueda', 'Rueda'], ['solo', 'Solo']] as const).map(([value, label]) => (
            <button
              type="button"
              className={props.practiceMode === value ? 'selected' : ''}
              aria-pressed={props.practiceMode === value}
              onClick={() => props.onPracticeModeChange(value)}
              key={value}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      <section className="setting-card" aria-labelledby="tempo-heading">
        <div className="setting-heading">
          <h2 id="tempo-heading">Tempo</h2>
          <strong>{props.preferences.bpm} BPM</strong>
        </div>
        <input
          aria-label="Tempo in beats per minute"
          type="range"
          min="80"
          max="240"
          value={props.preferences.bpm}
          onChange={(event) => props.onBpmChange(Number(event.target.value))}
        />
        <div className="range-labels"><span>80</span><span>240</span></div>
      </section>

      <section className="setting-card" aria-labelledby="duration-heading">
        <h2 id="duration-heading">Session length</h2>
        <div className="chip-group">
          {DURATIONS.map(([value, label]) => (
            <button
              className={`chip ${props.preferences.durationMs === value ? 'selected' : ''}`}
              type="button"
              aria-pressed={props.preferences.durationMs === value}
              onClick={() => props.onDurationChange(value)}
              key={label}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      <section className="setting-card" aria-labelledby="rhythm-heading">
        <h2 id="rhythm-heading">Rhythm</h2>
        <div className="segmented">
          {([
            ['salsa-three-two', '3–2 salsa'],
            ['salsa-two-three', '2–3 salsa'],
            ['metronome', 'Metronome'],
          ] as const).map(([value, label]) => (
            <button
              type="button"
              className={props.preferences.rhythmPattern === value ? 'selected' : ''}
              aria-pressed={props.preferences.rhythmPattern === value}
              onClick={() => props.onRhythmChange(value)}
              key={value}
            >
              {label}
            </button>
          ))}
        </div>
      </section>

      <section className="setting-card" aria-labelledby="spoken-calls-heading">
        <div className="setting-heading">
          <div>
            <h2 id="spoken-calls-heading">Spoken figure calls</h2>
            <p>Calls are prepared before practice and cached on this device.</p>
          </div>
          <label className="toggle-control">
            <input
              type="checkbox"
              checked={spokenCallsActive}
              disabled={!props.speechConfigured}
              onChange={(event) => props.onSpokenCallsChange(event.target.checked)}
            />
            <span>{spokenCallsActive ? 'On' : 'Off'}</span>
          </label>
        </div>
        {!props.speechConfigured && (
          <p className="field-message">Speech is unavailable until the account service is configured. Cue sounds will still work.</p>
        )}
      </section>

      <section className="setting-card figures-summary" aria-labelledby="figures-heading">
        <div>
          <h2 id="figures-heading">{modeLabel(props.practiceMode)} figures</h2>
          <p><strong>{props.selectedCount}</strong> of {props.totalCount} selected</p>
          {props.activePresetName && <p className="active-preset-name">Preset: {props.activePresetName}</p>}
        </div>
        <button className="text-button" type="button" onClick={props.onOpenChooser}>Choose {props.practiceMode} figures</button>
      </section>

      <button className="primary-button start-button" type="button" onClick={props.onStart} disabled={props.selectedCount === 0}>
        Start practice
      </button>
      {props.selectedCount === 0 && <p className="field-message">Select at least one figure before starting.</p>}

      <footer className="setup-footer">
        <button className="text-button" type="button" onClick={props.onOpenAccount}>{props.accountLabel}</button>
        {props.canInstall && <button className="text-button" type="button" onClick={props.onInstall}>Install app</button>}
        <button className="text-button" type="button" onClick={props.onOpenAcknowledgements}>Acknowledgements</button>
      </footer>
    </main>
  )
}

function modeLabel(mode: PracticeMode): string {
  return mode === 'rueda' ? 'Rueda' : 'Solo'
}
