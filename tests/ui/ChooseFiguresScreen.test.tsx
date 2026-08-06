import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Figure, FigurePreset } from '../../src/core'
import { ChooseFiguresScreen } from '../../src/ui'

const figures: Figure[] = [
  { id: 'one', name: 'Enchufla', durationEightCounts: 1, selected: true, frequency: 'normal', practiceMode: 'rueda', spokenText: null, speechLocale: 'es-ES' },
  { id: 'two', name: 'Vacílala', durationEightCounts: 2, selected: false, frequency: 'normal', practiceMode: 'rueda', spokenText: null, speechLocale: 'es-ES' },
]
const presets: FigurePreset[] = [
  { id: 'all', name: 'All figures', figureIds: ['one', 'two'], practiceMode: 'rueda' },
]

describe('ChooseFiguresScreen', () => {
  it('separates chosen figures, toggles them, and returns with Done', async () => {
    const user = userEvent.setup()
    const onToggle = vi.fn()
    const onDone = vi.fn()
    renderChooser({ onToggle, onDone })

    expect(within(screen.getByRole('region', { name: 'Chosen' })).getByText('Enchufla')).toBeVisible()
    expect(within(screen.getByRole('region', { name: 'Unchosen' })).getByText('Vacílala')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Choose Vacílala' }))
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(onToggle).toHaveBeenCalledWith(figures[1], true)
    expect(onDone).toHaveBeenCalledOnce()
  })

  it('adds a validated figure from the unified chooser', async () => {
    const user = userEvent.setup()
    const onSaveFigure = vi.fn(async () => true)
    renderChooser({ onSaveFigure })
    await user.click(screen.getByRole('button', { name: 'Add figure' }))
    await user.type(screen.getByLabelText('Figure name'), 'Setenta')
    const duration = screen.getByLabelText('Number of eight-counts (1–16)')
    await user.clear(duration)
    await user.type(duration, '3')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSaveFigure).toHaveBeenCalledWith(null, 'Setenta', 3, null, 'es-ES')
  })

  it('requires sign-in to add speech settings to a new figure', async () => {
    const user = userEvent.setup()
    renderChooser({ signedIn: false })
    await user.click(screen.getByRole('button', { name: 'Add figure' }))
    expect(screen.getByRole('group', { name: 'Spoken call' })).toBeDisabled()
    expect(screen.getByText(/Sign in to add or change a voice/)).toBeVisible()
  })

  it('keeps figure-editor scrolling inside the modal and locks the page behind it', async () => {
    const user = userEvent.setup()
    renderChooser()

    await user.click(screen.getByRole('button', { name: 'Edit Enchufla' }))

    expect(screen.getByRole('dialog', { name: 'Edit Rueda figure' })).toHaveClass('figure-editor-dialog')
    expect(document.body.style.overflow).toBe('hidden')
    expect(document.documentElement.style.overflow).toBe('hidden')

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(document.body.style.overflow).toBe('')
    expect(document.documentElement.style.overflow).toBe('')
  })

  it('applies a preset and closes the popup', async () => {
    const user = userEvent.setup()
    const onApplyPreset = vi.fn()
    renderChooser({ onApplyPreset })
    await user.click(screen.getByRole('button', { name: 'Presets' }))
    await user.click(screen.getByRole('button', { name: 'Apply preset All figures' }))
    expect(onApplyPreset).toHaveBeenCalledWith(presets[0])
    expect(screen.queryByRole('dialog', { name: 'Rueda presets' })).not.toBeInTheDocument()
  })

  it('creates a named preset from the current chosen figures and validates duplicate names', async () => {
    const user = userEvent.setup()
    const onSavePreset = vi.fn(async () => true)
    renderChooser({ onSavePreset })
    await user.click(screen.getByRole('button', { name: 'Presets' }))
    await user.click(screen.getByRole('button', { name: 'Create preset' }))
    const name = screen.getByLabelText('Preset name')
    await user.type(name, 'all FIGURES')
    expect(screen.getByText('Preset names must be unique.')).toBeVisible()
    await user.clear(name)
    await user.type(name, 'My practice')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSavePreset).toHaveBeenCalledWith(null, 'My practice', ['one'])
  })
})

function renderChooser(overrides: Partial<React.ComponentProps<typeof ChooseFiguresScreen>> = {}) {
  const props: React.ComponentProps<typeof ChooseFiguresScreen> = {
    practiceMode: 'rueda',
    figures,
    presets,
    activePresetId: null,
    signedIn: true,
    onDone: vi.fn(),
    onToggle: vi.fn(),
    onSaveFigure: vi.fn(async () => true),
    onPreviewFigure: vi.fn(async () => true),
    onDeleteFigure: vi.fn(),
    onRestore: vi.fn(),
    onApplyPreset: vi.fn(),
    onSavePreset: vi.fn(async () => true),
    onDeletePreset: vi.fn(),
    ...overrides,
  }
  render(<ChooseFiguresScreen {...props} />)
}
