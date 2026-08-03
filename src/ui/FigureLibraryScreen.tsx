import { useState } from 'react'
import type { Figure } from '../core'

interface Props {
  figures: Figure[]
  onBack: () => void
  onToggle: (figure: Figure, selected: boolean) => void
  onSave: (id: string | null, name: string, duration: number) => Promise<boolean>
  onDelete: (figure: Figure) => void
  onRestore: () => void
}

export function FigureLibraryScreen({ figures, onBack, onToggle, onSave, onDelete, onRestore }: Props) {
  const [editor, setEditor] = useState<Figure | 'new' | null>(null)
  const [deleting, setDeleting] = useState<Figure | null>(null)
  const [restoring, setRestoring] = useState(false)

  return (
    <main className="screen library-screen">
      <header className="top-bar">
        <button className="icon-button" type="button" onClick={onBack} aria-label="Back">←</button>
        <h1>Figure library</h1>
        <button className="text-button" type="button" onClick={() => setRestoring(true)}>Restore</button>
      </header>
      <p className="intro">Choose figures for practice. Edit each figure’s name and number of eight-counts.</p>

      <div className="figure-list">
        {figures.map((figure) => (
          <article className="figure-card" key={figure.id}>
            <label className="check-control">
              <input
                type="checkbox"
                checked={figure.selected}
                onChange={(event) => onToggle(figure, event.target.checked)}
              />
              <span className="visually-hidden">Select {figure.name}</span>
            </label>
            <button className="figure-main" type="button" onClick={() => setEditor(figure)}>
              <strong>{figure.name}</strong>
              <span>{figure.durationEightCounts} eight-count{figure.durationEightCounts === 1 ? '' : 's'}</span>
            </button>
            <button className="danger-text" type="button" onClick={() => setDeleting(figure)} aria-label={`Delete ${figure.name}`}>Delete</button>
          </article>
        ))}
      </div>

      <button className="floating-button" type="button" onClick={() => setEditor('new')} aria-label="Add figure">+</button>

      {editor && (
        <FigureEditor
          figure={editor === 'new' ? null : editor}
          onDismiss={() => setEditor(null)}
          onSave={async (name, duration) => {
            if (await onSave(editor === 'new' ? null : editor.id, name, duration)) setEditor(null)
          }}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title={`Delete ${deleting.name}?`}
          description="This removes the figure from the local library on this browser."
          confirmLabel="Delete"
          destructive
          onCancel={() => setDeleting(null)}
          onConfirm={() => { onDelete(deleting); setDeleting(null) }}
        />
      )}

      {restoring && (
        <ConfirmDialog
          title="Restore starter figures?"
          description="This replaces the current library with the six editable starter figures."
          confirmLabel="Restore"
          onCancel={() => setRestoring(false)}
          onConfirm={() => { onRestore(); setRestoring(false) }}
        />
      )}
    </main>
  )
}

function FigureEditor({
  figure,
  onDismiss,
  onSave,
}: {
  figure: Figure | null
  onDismiss: () => void
  onSave: (name: string, duration: number) => void
}) {
  const [name, setName] = useState(figure?.name ?? '')
  const [duration, setDuration] = useState(String(figure?.durationEightCounts ?? 1))
  const parsedDuration = Number(duration)
  const valid = name.trim().length > 0 && Number.isInteger(parsedDuration) && parsedDuration >= 1 && parsedDuration <= 16

  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onDismiss() }}>
      <section className="dialog" role="dialog" aria-modal="true" aria-labelledby="figure-editor-title">
        <h2 id="figure-editor-title">{figure ? 'Edit figure' : 'Add figure'}</h2>
        <label>
          Figure name
          <input autoFocus value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
        </label>
        <label>
          Number of eight-counts (1–16)
          <input
            type="number"
            inputMode="numeric"
            min="1"
            max="16"
            value={duration}
            onChange={(event) => setDuration(event.target.value)}
          />
        </label>
        {!valid && <p className="field-message">Enter a name and a duration from 1 to 16.</p>}
        <div className="dialog-actions">
          <button className="text-button" type="button" onClick={onDismiss}>Cancel</button>
          <button className="primary-button" type="button" disabled={!valid} onClick={() => onSave(name.trim(), parsedDuration)}>Save</button>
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

