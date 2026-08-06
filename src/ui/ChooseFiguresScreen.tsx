import { useEffect, useState } from 'react'
import type { Figure, FigurePreset, PracticeMode, SpeechLocale } from '../core'
import { isGuestStarterSpeech } from '../speech'

interface Props {
  figures: Figure[]
  presets: FigurePreset[]
  practiceMode: PracticeMode
  activePresetId: string | null
  signedIn: boolean
  onDone: () => void
  onToggle: (figure: Figure, selected: boolean) => void
  onSaveFigure: (
    id: string | null,
    name: string,
    duration: number,
    spokenText: string | null,
    speechLocale: SpeechLocale,
  ) => Promise<boolean>
  onPreviewFigure: (figure: Pick<Figure, 'id' | 'name' | 'spokenText' | 'speechLocale' | 'practiceMode'>) => Promise<boolean>
  onDeleteFigure: (figure: Figure) => void
  onRestore: () => void
  onApplyPreset: (preset: FigurePreset) => void
  onSavePreset: (id: string | null, name: string, figureIds: string[]) => Promise<boolean>
  onDeletePreset: (preset: FigurePreset) => void
}

export function ChooseFiguresScreen(props: Props) {
  const [figureEditor, setFigureEditor] = useState<Figure | 'new' | null>(null)
  const [deletingFigure, setDeletingFigure] = useState<Figure | null>(null)
  const [restoring, setRestoring] = useState(false)
  const [presetsOpen, setPresetsOpen] = useState(false)
  const [presetEditor, setPresetEditor] = useState<FigurePreset | 'new' | null>(null)
  const [deletingPreset, setDeletingPreset] = useState<FigurePreset | null>(null)
  const dialogOpen = figureEditor !== null
    || deletingFigure !== null
    || restoring
    || presetsOpen
    || presetEditor !== null
    || deletingPreset !== null
  const chosen = props.figures.filter((figure) => figure.selected)
  const unchosen = props.figures.filter((figure) => !figure.selected)
  const practiceLabel = modeLabel(props.practiceMode)

  useEffect(() => {
    if (!dialogOpen) return
    const bodyOverflow = document.body.style.overflow
    const documentOverflow = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = bodyOverflow
      document.documentElement.style.overflow = documentOverflow
    }
  }, [dialogOpen])

  return (
    <main className="screen chooser-screen">
      <header className="top-bar chooser-top-bar">
        <button className="text-button chooser-header-action" type="button" onClick={() => setPresetsOpen(true)}>Presets</button>
        <h1>{practiceLabel} figures</h1>
        <button className="text-button chooser-header-action" type="button" onClick={props.onDone}>Done</button>
      </header>
      <p className="intro">Choose figures for {practiceLabel.toLowerCase()} practice. Presets in the other practice type remain separate.</p>

      <FigureSection
        title="Chosen"
        figures={chosen}
        signedIn={props.signedIn}
        emptyMessage="No figures chosen. Choose at least one before starting practice."
        onToggle={(figure) => props.onToggle(figure, false)}
        onEdit={setFigureEditor}
      />
      <FigureSection
        title="Unchosen"
        figures={unchosen}
        signedIn={props.signedIn}
        emptyMessage="Every figure is currently chosen."
        onToggle={(figure) => props.onToggle(figure, true)}
        onEdit={setFigureEditor}
      />

      <div className="chooser-tools">
        <button className="secondary-button" type="button" onClick={() => setRestoring(true)}>Restore {practiceLabel.toLowerCase()} starter figures</button>
      </div>
      <button className="floating-button" type="button" onClick={() => setFigureEditor('new')} aria-label="Add figure">+</button>

      {figureEditor && (
        <FigureEditor
          figure={figureEditor === 'new' ? null : figureEditor}
          practiceMode={props.practiceMode}
          signedIn={props.signedIn}
          onDismiss={() => setFigureEditor(null)}
          onDelete={figureEditor === 'new' ? undefined : () => {
            setDeletingFigure(figureEditor)
            setFigureEditor(null)
          }}
          onPreview={props.onPreviewFigure}
          onSave={async (name, duration, spokenText, speechLocale) => {
            if (await props.onSaveFigure(
              figureEditor === 'new' ? null : figureEditor.id,
              name,
              duration,
              spokenText,
              speechLocale,
            )) setFigureEditor(null)
          }}
        />
      )}

      {presetsOpen && (
        <PresetDialog
          presets={props.presets}
          practiceMode={props.practiceMode}
          activePresetId={props.activePresetId}
          onClose={() => setPresetsOpen(false)}
          onApply={(preset) => {
            props.onApplyPreset(preset)
            setPresetsOpen(false)
          }}
          onCreate={() => { setPresetsOpen(false); setPresetEditor('new') }}
          onEdit={(preset) => { setPresetsOpen(false); setPresetEditor(preset) }}
          onDelete={(preset) => { setPresetsOpen(false); setDeletingPreset(preset) }}
        />
      )}

      {presetEditor && (
        <PresetEditor
          preset={presetEditor === 'new' ? null : presetEditor}
          practiceMode={props.practiceMode}
          figures={props.figures}
          presets={props.presets}
          initialFigureIds={presetEditor === 'new' ? chosen.map((figure) => figure.id) : presetEditor.figureIds}
          onDismiss={() => setPresetEditor(null)}
          onSave={async (name, figureIds) => {
            if (await props.onSavePreset(presetEditor === 'new' ? null : presetEditor.id, name, figureIds)) setPresetEditor(null)
          }}
        />
      )}

      {deletingFigure && (
        <ConfirmDialog
          title={`Delete ${deletingFigure.name}?`}
          description={figureDeleteDescription(deletingFigure, props.presets)}
          confirmLabel="Delete"
          destructive
          onCancel={() => setDeletingFigure(null)}
          onConfirm={() => {
            props.onDeleteFigure(deletingFigure)
            setDeletingFigure(null)
          }}
        />
      )}

      {deletingPreset && (
        <ConfirmDialog
          title={`Delete ${deletingPreset.name}?`}
          description="The current chosen figures will stay unchanged. This preset cannot be recovered."
          confirmLabel="Delete"
          destructive
          onCancel={() => setDeletingPreset(null)}
          onConfirm={() => {
            props.onDeletePreset(deletingPreset)
            setDeletingPreset(null)
          }}
        />
      )}

      {restoring && (
        <ConfirmDialog
          title={`Restore ${practiceLabel.toLowerCase()} starter figures?`}
          description={restoreDescription(props.practiceMode, props.figures, props.presets)}
          confirmLabel="Restore"
          onCancel={() => setRestoring(false)}
          onConfirm={() => {
            props.onRestore()
            setRestoring(false)
          }}
        />
      )}
    </main>
  )
}

function FigureSection({
  title,
  figures,
  signedIn,
  emptyMessage,
  onToggle,
  onEdit,
}: {
  title: string
  figures: Figure[]
  signedIn: boolean
  emptyMessage: string
  onToggle: (figure: Figure) => void
  onEdit: (figure: Figure) => void
}) {
  return (
    <section className={`figure-section ${title.toLowerCase()}`} aria-labelledby={`${title.toLowerCase()}-figures-heading`}>
      <div className="section-heading">
        <h2 id={`${title.toLowerCase()}-figures-heading`}>{title}</h2>
        <span>{figures.length}</span>
      </div>
      {figures.length === 0 ? <p className="empty-state">{emptyMessage}</p> : (
        <div className="figure-list">
          {figures.map((figure) => (
            <article className="figure-card" key={figure.id}>
              <button
                className="figure-main figure-toggle"
                type="button"
                onClick={() => onToggle(figure)}
                aria-label={`${title === 'Chosen' ? 'Unchoose' : 'Choose'} ${figure.name}`}
              >
                <strong>{figure.name}</strong>
                <span>{figure.durationEightCounts} eight-count{figure.durationEightCounts === 1 ? '' : 's'} · {speechDescription(figure, signedIn)}</span>
              </button>
              <button className="text-button figure-edit" type="button" onClick={() => onEdit(figure)} aria-label={`Edit ${figure.name}`}>Edit</button>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}

function PresetDialog({
  presets,
  practiceMode,
  activePresetId,
  onClose,
  onApply,
  onCreate,
  onEdit,
  onDelete,
}: {
  presets: FigurePreset[]
  practiceMode: PracticeMode
  activePresetId: string | null
  onClose: () => void
  onApply: (preset: FigurePreset) => void
  onCreate: () => void
  onEdit: (preset: FigurePreset) => void
  onDelete: (preset: FigurePreset) => void
}) {
  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className="dialog preset-dialog" role="dialog" aria-modal="true" aria-labelledby="presets-title">
        <div className="dialog-heading">
          <h2 id="presets-title">{modeLabel(practiceMode)} presets</h2>
          <button className="icon-button" type="button" onClick={onClose} aria-label="Close presets">×</button>
        </div>
        <p className="dialog-intro">Choose a saved {modeLabel(practiceMode).toLowerCase()} figure list or create one from your current choice.</p>
        <div className="preset-list">
          {presets.map((preset) => (
            <article className={`preset-row ${preset.id === activePresetId ? 'active' : ''}`} key={preset.id}>
              <button className="preset-apply" type="button" onClick={() => onApply(preset)} aria-label={`Apply preset ${preset.name}`}>
                <strong>{preset.name}</strong>
                <span>{preset.figureIds.length} figure{preset.figureIds.length === 1 ? '' : 's'}{preset.id === activePresetId ? ' · Active' : ''}</span>
              </button>
              <button className="text-button" type="button" onClick={() => onEdit(preset)} aria-label={`Edit preset ${preset.name}`}>Edit</button>
              <button className="danger-text" type="button" onClick={() => onDelete(preset)} aria-label={`Delete preset ${preset.name}`}>Delete</button>
            </article>
          ))}
        </div>
        <button className="primary-button full-width preset-create" type="button" onClick={onCreate}>Create preset</button>
      </section>
    </div>
  )
}

function PresetEditor({
  preset,
  practiceMode,
  figures,
  presets,
  initialFigureIds,
  onDismiss,
  onSave,
}: {
  preset: FigurePreset | null
  practiceMode: PracticeMode
  figures: Figure[]
  presets: FigurePreset[]
  initialFigureIds: string[]
  onDismiss: () => void
  onSave: (name: string, figureIds: string[]) => void
}) {
  const [name, setName] = useState(preset?.name ?? '')
  const [figureIds, setFigureIds] = useState(() => new Set(initialFigureIds))
  const normalizedName = name.trim().toLowerCase()
  const duplicateName = presets.some((candidate) => candidate.id !== preset?.id && candidate.name.trim().toLowerCase() === normalizedName)
  const validName = name.trim().length > 0 && name.trim().length <= 80 && !duplicateName
  const valid = validName && figureIds.size > 0

  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onDismiss() }}>
      <section className="dialog preset-editor" role="dialog" aria-modal="true" aria-labelledby="preset-editor-title">
        <h2 id="preset-editor-title">{preset ? `Edit ${modeLabel(practiceMode)} preset` : `Create ${modeLabel(practiceMode)} preset`}</h2>
        <label>
          Preset name
          <input autoFocus value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
        </label>
        {duplicateName && <p className="field-message">Preset names must be unique.</p>}
        <fieldset className="preset-members">
          <legend>Figures</legend>
          {figures.map((figure) => (
            <label className="preset-member" key={figure.id}>
              <input
                type="checkbox"
                checked={figureIds.has(figure.id)}
                onChange={(event) => {
                  const next = new Set(figureIds)
                  if (event.target.checked) next.add(figure.id)
                  else next.delete(figure.id)
                  setFigureIds(next)
                }}
              />
              <span>{figure.name}</span>
            </label>
          ))}
        </fieldset>
        {figureIds.size === 0 && <p className="field-message">Choose at least one figure.</p>}
        <div className="dialog-actions">
          <button className="text-button" type="button" onClick={onDismiss}>Cancel</button>
          <button
            className="primary-button"
            type="button"
            disabled={!valid}
            onClick={() => onSave(name.trim(), figures.filter((figure) => figureIds.has(figure.id)).map((figure) => figure.id))}
          >
            Save
          </button>
        </div>
      </section>
    </div>
  )
}

function FigureEditor({
  figure,
  practiceMode,
  signedIn,
  onDismiss,
  onSave,
  onPreview,
  onDelete,
}: {
  figure: Figure | null
  practiceMode: PracticeMode
  signedIn: boolean
  onDismiss: () => void
  onSave: (name: string, duration: number, spokenText: string | null, speechLocale: SpeechLocale) => void
  onPreview: (figure: Pick<Figure, 'id' | 'name' | 'spokenText' | 'speechLocale' | 'practiceMode'>) => Promise<boolean>
  onDelete?: () => void
}) {
  const [name, setName] = useState(figure?.name ?? '')
  const [duration, setDuration] = useState(String(figure?.durationEightCounts ?? 1))
  const [spokenText, setSpokenText] = useState(figure?.spokenText ?? '')
  const [speechLocale, setSpeechLocale] = useState<SpeechLocale>(figure?.speechLocale ?? 'es-ES')
  const [previewing, setPreviewing] = useState(false)
  const [previewFailed, setPreviewFailed] = useState(false)
  const parsedDuration = Number(duration)
  const valid = name.trim().length > 0 && Number.isInteger(parsedDuration) && parsedDuration >= 1 && parsedDuration <= 16

  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onDismiss() }}>
      <section className="dialog figure-editor-dialog" role="dialog" aria-modal="true" aria-labelledby="figure-editor-title">
        <h2 id="figure-editor-title">{figure ? `Edit ${modeLabel(practiceMode)} figure` : `Add ${modeLabel(practiceMode)} figure`}</h2>
        <label>
          Figure name
          <input autoFocus value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
        </label>
        <fieldset className="speech-editor" disabled={!signedIn}>
          <legend>Spoken call</legend>
          <label>
            Short call (optional)
            <input
              value={spokenText}
              maxLength={80}
              placeholder={name.trim() || 'Uses the figure name'}
              onChange={(event) => setSpokenText(event.target.value)}
            />
          </label>
          <label>
            Pronunciation language
            <select value={speechLocale} onChange={(event) => setSpeechLocale(event.target.value as SpeechLocale)}>
              <option value="en-US">English</option>
              <option value="es-ES">Spanish</option>
              <option value="sr-Latn-RS">Serbian — Latin</option>
              <option value="sr-RS">Serbian — Cyrillic</option>
            </select>
          </label>
          <button
            className="secondary-button"
            type="button"
            disabled={!valid || previewing}
            onClick={() => {
              setPreviewing(true)
              setPreviewFailed(false)
              void onPreview({
                id: figure?.id ?? 'preview-custom-figure',
                name: name.trim(),
                spokenText: spokenText.trim() || null,
                speechLocale,
                practiceMode,
              }).then((played) => setPreviewFailed(!played)).finally(() => setPreviewing(false))
            }}
          >
            {previewing ? 'Preparing voice…' : 'Preview voice'}
          </button>
        </fieldset>
        {!signedIn && <p className="field-message">Sign in to add or change a voice for this figure. It will use the cue sound until then.</p>}
        {previewFailed && <p className="field-message">The voice could not be prepared. Try again when you are online.</p>}
        <label>
          Number of eight-counts (1–16)
          <input type="number" inputMode="numeric" min="1" max="16" value={duration} onChange={(event) => setDuration(event.target.value)} />
        </label>
        {!valid && <p className="field-message">Enter a name and a duration from 1 to 16.</p>}
        <div className="dialog-actions split-actions">
          {onDelete && <button className="danger-text" type="button" onClick={onDelete}>Delete</button>}
          <span />
          <button className="text-button" type="button" onClick={onDismiss}>Cancel</button>
          <button
            className="primary-button"
            type="button"
            disabled={!valid}
            onClick={() => onSave(name.trim(), parsedDuration, spokenText.trim() || null, speechLocale)}
          >Save</button>
        </div>
      </section>
    </div>
  )
}

function ConfirmDialog({
  title,
  description,
  confirmLabel,
  destructive = false,
  onCancel,
  onConfirm,
}: {
  title: string
  description: string
  confirmLabel: string
  destructive?: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  return (
    <div className="dialog-backdrop">
      <section className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-description">
        <h2 id="confirm-title">{title}</h2>
        <p id="confirm-description">{description}</p>
        <div className="dialog-actions">
          <button className="text-button" type="button" onClick={onCancel}>Cancel</button>
          <button className={destructive ? 'danger-button' : 'primary-button'} type="button" onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </section>
    </div>
  )
}

function figureDeleteDescription(figure: Figure, presets: FigurePreset[]): string {
  const affected = presets.filter((preset) => preset.figureIds.includes(figure.id))
  if (affected.length === 0) return 'This permanently removes the figure from your library.'
  const empty = affected.filter((preset) => preset.figureIds.length === 1).length
  return `This also removes the figure from ${affected.length} preset${affected.length === 1 ? '' : 's'}${empty > 0 ? ` and deletes ${empty} preset${empty === 1 ? '' : 's'} left empty` : ''}.`
}

function restoreDescription(mode: PracticeMode, figures: Figure[], presets: FigurePreset[]): string {
  const starterIds = new Set(mode === 'rueda'
    ? ['starter-guapea', 'starter-dile-que-no', 'starter-enchufla', 'starter-vacilala', 'starter-exhibela', 'starter-enchufla-doble']
    : ['starter-solo-echo', 'starter-solo-son', 'starter-solo-cumbia'])
  const removedIds = new Set(figures.filter((figure) => !starterIds.has(figure.id)).map((figure) => figure.id))
  const affected = presets.filter((preset) => preset.figureIds.some((id) => removedIds.has(id))).length
  const count = mode === 'rueda' ? 'six' : 'three'
  return `This replaces the ${modeLabel(mode).toLowerCase()} library with its ${count} starter figures${affected > 0 ? ` and prunes removed figures from ${affected} preset${affected === 1 ? '' : 's'}` : ''}. Presets left empty will be deleted.`
}

function modeLabel(mode: PracticeMode): string {
  return mode === 'rueda' ? 'Rueda' : 'Solo'
}

function speechLocaleLabel(locale: SpeechLocale): string {
  if (locale === 'en-US') return 'English'
  if (locale === 'sr-Latn-RS') return 'Serbian Latin'
  if (locale === 'sr-RS') return 'Serbian Cyrillic'
  return 'Spanish'
}

function speechDescription(figure: Figure, signedIn: boolean): string {
  if (signedIn || isGuestStarterSpeech(figure)) return `${speechLocaleLabel(figure.speechLocale)} call`
  return 'Cue only · sign in for voice'
}
