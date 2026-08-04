import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { SetupScreen } from '../../src/ui'

describe('SetupScreen', () => {
  it('changes duration and rhythm and starts a valid session', async () => {
    const user = userEvent.setup()
    const onDurationChange = vi.fn()
    const onRhythmChange = vi.fn()
    const onSpokenCallsChange = vi.fn()
    const onStart = vi.fn()
    render(
      <SetupScreen
        practiceMode="rueda"
        preferences={{ bpm: 180, durationMs: 600_000, rhythmPattern: 'salsa-three-two', spokenCallsEnabled: true }}
        selectedCount={4}
        totalCount={6}
        activePresetName="Class favorites"
        canInstall={false}
        accountLabel="Sign in (optional)"
        speechConfigured
        onPracticeModeChange={vi.fn()}
        onBpmChange={vi.fn()}
        onDurationChange={onDurationChange}
        onRhythmChange={onRhythmChange}
        onSpokenCallsChange={onSpokenCallsChange}
        onOpenChooser={vi.fn()}
        onOpenAcknowledgements={vi.fn()}
        onOpenAccount={vi.fn()}
        onInstall={vi.fn()}
        onStart={onStart}
      />,
    )
    await user.click(screen.getByRole('button', { name: '15 min' }))
    await user.click(screen.getByRole('button', { name: 'Metronome' }))
    await user.click(screen.getByRole('checkbox'))
    await user.click(screen.getByRole('button', { name: 'Start practice' }))
    expect(onDurationChange).toHaveBeenCalledWith(900_000)
    expect(onRhythmChange).toHaveBeenCalledWith('metronome')
    expect(onSpokenCallsChange).toHaveBeenCalledWith(false)
    expect(onStart).toHaveBeenCalledOnce()
    expect(screen.getByText('Preset: Class favorites')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Choose rueda figures' })).toBeVisible()
  })

  it('disables start when no figures are selected', () => {
    render(
      <SetupScreen
        practiceMode="rueda"
        preferences={{ bpm: 180, durationMs: 600_000, rhythmPattern: 'salsa-three-two', spokenCallsEnabled: true }}
        selectedCount={0}
        totalCount={6}
        activePresetName={null}
        canInstall={false}
        accountLabel="Sign in (optional)"
        speechConfigured
        onPracticeModeChange={vi.fn()}
        onBpmChange={vi.fn()}
        onDurationChange={vi.fn()}
        onRhythmChange={vi.fn()}
        onSpokenCallsChange={vi.fn()}
        onOpenChooser={vi.fn()}
        onOpenAcknowledgements={vi.fn()}
        onOpenAccount={vi.fn()}
        onInstall={vi.fn()}
        onStart={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: 'Start practice' })).toBeDisabled()
    expect(screen.getByText('Select at least one figure before starting.')).toBeVisible()
  })

  it('switches between explicitly labeled Rueda and Solo practice', async () => {
    const user = userEvent.setup()
    const onPracticeModeChange = vi.fn()
    render(
      <SetupScreen
        practiceMode="solo"
        preferences={{ bpm: 180, durationMs: 600_000, rhythmPattern: 'salsa-three-two', spokenCallsEnabled: true }}
        selectedCount={3}
        totalCount={3}
        activePresetName={null}
        canInstall={false}
        accountLabel="Sign in (optional)"
        speechConfigured
        onPracticeModeChange={onPracticeModeChange}
        onBpmChange={vi.fn()}
        onDurationChange={vi.fn()}
        onRhythmChange={vi.fn()}
        onSpokenCallsChange={vi.fn()}
        onOpenChooser={vi.fn()}
        onOpenAcknowledgements={vi.fn()}
        onOpenAccount={vi.fn()}
        onInstall={vi.fn()}
        onStart={vi.fn()}
      />,
    )

    expect(screen.getByRole('button', { name: 'Solo' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Choose solo figures' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Rueda' }))
    expect(onPracticeModeChange).toHaveBeenCalledWith('rueda')
  })
})
