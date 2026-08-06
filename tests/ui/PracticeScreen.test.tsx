import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Figure, PracticeSnapshot } from '../../src/core'
import { PracticeScreen } from '../../src/ui'

const figure: Figure = {
  id: 'starter-enchufla',
  name: 'Enchufla',
  durationEightCounts: 1,
  selected: true,
  frequency: 'normal',
  practiceMode: 'rueda',
  spokenText: null,
  speechLocale: 'es-ES',
}

const snapshot: PracticeSnapshot = {
  phase: 'basic',
  action: { type: 'basic' },
  count: 5,
  calledFigure: figure,
  activeElapsedMs: 1_000,
}

describe('PracticeScreen spoken-call accessibility', () => {
  it('places the wake-lock warning in a compact banner at the top', () => {
    const warning = 'Keep this app visible. Your browser could not prevent the screen from locking; disable auto-lock if needed.'
    renderScreen({ wakeWarning: warning })

    const banner = screen.getByRole('status')
    expect(banner).toHaveClass('wake-warning')
    expect(banner).toHaveTextContent(warning)
    expect(banner.parentElement?.firstElementChild).toBe(banner)
  })

  it('avoids a duplicate live announcement when synthesized speech is ready', () => {
    renderScreen({ spokenCallsEnabled: true, unavailableSpeechFigureIds: [] })
    expect(screen.getByText('Next').closest('aside')).toHaveAttribute('aria-live', 'off')
  })

  it('keeps the visual call live when speech falls back to the cue', () => {
    renderScreen({ spokenCallsEnabled: true, unavailableSpeechFigureIds: [figure.id] })
    expect(screen.getByText('Next').closest('aside')).toHaveAttribute('aria-live', 'assertive')
  })
})

function renderScreen(overrides: Partial<React.ComponentProps<typeof PracticeScreen>> = {}) {
  render(<PracticeScreen
    snapshot={snapshot}
    practiceMode="rueda"
    bpm={180}
    durationMs={null}
    wakeWarning={null}
    spokenCallsEnabled
    unavailableSpeechFigureIds={[]}
    speechWarning={null}
    preparing={false}
    onBpmChange={vi.fn()}
    onPause={vi.fn()}
    onResume={vi.fn()}
    onStop={vi.fn()}
    onDone={vi.fn()}
    {...overrides}
  />)
}
