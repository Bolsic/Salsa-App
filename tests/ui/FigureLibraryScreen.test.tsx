import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import type { Figure } from '../../src/core'
import { FigureLibraryScreen } from '../../src/ui'

const figure: Figure = { id: 'one', name: 'Enchufla', durationEightCounts: 1, selected: true, frequency: 'normal' }

describe('FigureLibraryScreen', () => {
  it('adds a validated figure', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn(async () => true)
    render(
      <FigureLibraryScreen
        figures={[figure]}
        onBack={vi.fn()}
        onToggle={vi.fn()}
        onSave={onSave}
        onDelete={vi.fn()}
        onRestore={vi.fn()}
      />,
    )
    await user.click(screen.getByRole('button', { name: 'Add figure' }))
    await user.type(screen.getByLabelText('Figure name'), 'Setenta')
    const duration = screen.getByLabelText('Number of eight-counts (1–16)')
    await user.clear(duration)
    await user.type(duration, '3')
    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onSave).toHaveBeenCalledWith(null, 'Setenta', 3)
  })
})

