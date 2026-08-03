import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { AccountScreen } from '../../src/ui'

function defaultProps() {
  return {
    configured: true,
    configurationError: null,
    userEmail: null,
    syncStatus: 'idle' as const,
    syncMessage: null,
    recoveryMode: false,
    onBack: vi.fn(),
    onSignIn: vi.fn(async () => undefined),
    onSignUp: vi.fn(async () => ({ user: null, requiresEmailConfirmation: true })),
    onResetRequest: vi.fn(async () => undefined),
    onPasswordUpdate: vi.fn(async () => undefined),
    onSignOut: vi.fn(async () => undefined),
    onSync: vi.fn(async () => undefined),
  }
}

describe('AccountScreen', () => {
  it('keeps guest use available when accounts are not configured', async () => {
    const user = userEvent.setup()
    const props = { ...defaultProps(), configured: false }
    render(<AccountScreen {...props} />)
    expect(screen.getByText('Guest practice and local saving still work normally on this device.')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Continue as guest' }))
    expect(props.onBack).toHaveBeenCalledOnce()
  })

  it('creates an account and explains email verification', async () => {
    const user = userEvent.setup()
    const props = defaultProps()
    render(<AccountScreen {...props} />)
    await user.click(screen.getByRole('button', { name: 'Create an account' }))
    await user.type(screen.getByLabelText('Email address'), 'dancer@example.com')
    await user.type(screen.getByLabelText('Password'), 'good-password')
    await user.click(screen.getByRole('button', { name: 'Create account' }))
    expect(props.onSignUp).toHaveBeenCalledWith('dancer@example.com', 'good-password')
    expect(await screen.findByText(/Check your email to verify/)).toBeVisible()
  })

  it('shows account sync state and signs out', async () => {
    const user = userEvent.setup()
    const props = { ...defaultProps(), userEmail: 'dancer@example.com', syncStatus: 'synced' as const }
    render(<AccountScreen {...props} />)
    expect(screen.getByText('Saved to account')).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(props.onSignOut).toHaveBeenCalledOnce()
  })
})
