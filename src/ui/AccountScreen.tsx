import { useState, type FormEvent } from 'react'
import type { SignUpResult, SyncStatus } from '../auth'

interface Props {
  configured: boolean
  configurationError: string | null
  userEmail: string | null
  syncStatus: SyncStatus
  syncMessage: string | null
  recoveryMode: boolean
  onBack: () => void
  onSignIn: (email: string, password: string) => Promise<void>
  onSignUp: (email: string, password: string) => Promise<SignUpResult>
  onResetRequest: (email: string) => Promise<void>
  onPasswordUpdate: (password: string) => Promise<void>
  onSignOut: () => Promise<void>
  onSync: () => Promise<void>
}

type FormMode = 'sign-in' | 'sign-up' | 'forgot'

export function AccountScreen(props: Props) {
  const [mode, setMode] = useState<FormMode>('sign-in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await action()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The account request failed. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  if (!props.configured || props.configurationError) {
    return (
      <AccountLayout onBack={props.onBack}>
        <section className="setting-card prose-card account-unavailable">
          <h2>Accounts are not configured</h2>
          <p>Guest practice and local saving still work normally on this device.</p>
          <p className="field-message">{props.configurationError ?? 'The deployment is missing its Supabase URL and publishable key.'}</p>
        </section>
        <button className="primary-button full-width" type="button" onClick={props.onBack}>Continue as guest</button>
      </AccountLayout>
    )
  }

  if (props.userEmail && !props.recoveryMode) {
    return (
      <AccountLayout onBack={props.onBack}>
        <section className="account-profile setting-card">
          <div className="account-avatar" aria-hidden="true">{props.userEmail.slice(0, 1).toUpperCase()}</div>
          <p className="eyebrow">Signed in</p>
          <h2>{props.userEmail}</h2>
          <p>Your figures and practice settings are saved to this account and cached for offline use.</p>
          <SyncIndicator status={props.syncStatus} message={props.syncMessage} />
        </section>
        <button className="primary-button full-width" type="button" disabled={busy || props.syncStatus === 'syncing'} onClick={() => void run(props.onSync)}>
          Sync now
        </button>
        <button className="secondary-button full-width" type="button" disabled={busy} onClick={() => void run(props.onSignOut)}>
          Sign out
        </button>
      </AccountLayout>
    )
  }

  if (props.recoveryMode) {
    const valid = password.length >= 8 && password === confirmPassword
    return (
      <AccountLayout onBack={props.onBack}>
        <section className="setting-card auth-card">
          <p className="eyebrow">Account recovery</p>
          <h2>Choose a new password</h2>
          <form onSubmit={(event) => {
            event.preventDefault()
            if (!valid) return
            void run(async () => {
              await props.onPasswordUpdate(password)
              setNotice('Your password has been updated.')
              setPassword('')
              setConfirmPassword('')
            })
          }}>
            <PasswordField label="New password" value={password} onChange={setPassword} />
            <PasswordField label="Confirm new password" value={confirmPassword} onChange={setConfirmPassword} />
            {confirmPassword && password !== confirmPassword && <p className="field-message">Passwords do not match.</p>}
            <AccountMessages notice={notice} error={error} />
            <button className="primary-button full-width" type="submit" disabled={!valid || busy}>Update password</button>
          </form>
        </section>
      </AccountLayout>
    )
  }

  return (
    <AccountLayout onBack={props.onBack}>
      <section className="setting-card auth-card">
        <p className="eyebrow">Optional cloud backup</p>
        <h2>{mode === 'sign-in' ? 'Sign in' : mode === 'sign-up' ? 'Create account' : 'Reset password'}</h2>
        <p className="auth-description">
          {mode === 'sign-in' && 'Access your figures and settings on this or another device.'}
          {mode === 'sign-up' && 'Your current guest figures and settings will be copied into your new account.'}
          {mode === 'forgot' && 'We will email you a secure link to choose a new password.'}
        </p>

        <form onSubmit={(event) => handleSubmit(event, mode, email, password, props, run, setNotice)}>
          <label>
            Email address
            <input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
          {mode !== 'forgot' && <PasswordField label="Password" value={password} onChange={setPassword} autoComplete={mode === 'sign-up' ? 'new-password' : 'current-password'} />}
          {mode === 'sign-up' && <p className="input-help">Use at least 8 characters.</p>}
          <AccountMessages notice={notice} error={error} />
          <button className="primary-button full-width" type="submit" disabled={busy || !email.trim() || (mode !== 'forgot' && password.length < 8)}>
            {busy ? 'Please wait…' : mode === 'sign-in' ? 'Sign in' : mode === 'sign-up' ? 'Create account' : 'Send reset link'}
          </button>
        </form>

        <div className="auth-links">
          {mode !== 'sign-in' && <button className="text-button" type="button" onClick={() => switchMode('sign-in', setMode, setNotice, setError)}>Already have an account?</button>}
          {mode === 'sign-in' && <button className="text-button" type="button" onClick={() => switchMode('sign-up', setMode, setNotice, setError)}>Create an account</button>}
          {mode === 'sign-in' && <button className="text-button" type="button" onClick={() => switchMode('forgot', setMode, setNotice, setError)}>Forgot password?</button>}
        </div>
      </section>
      <button className="secondary-button full-width" type="button" onClick={props.onBack}>Continue without an account</button>
    </AccountLayout>
  )
}

function AccountLayout({ onBack, children }: { onBack: () => void; children: React.ReactNode }) {
  return (
    <main className="screen account-screen">
      <header className="top-bar">
        <button className="icon-button" type="button" onClick={onBack} aria-label="Back">←</button>
        <h1>Account</h1>
        <span className="top-bar-spacer" />
      </header>
      {children}
    </main>
  )
}

function PasswordField({ label, value, onChange, autoComplete = 'new-password' }: { label: string; value: string; onChange: (value: string) => void; autoComplete?: string }) {
  return (
    <label>
      {label}
      <input type="password" minLength={8} autoComplete={autoComplete} required value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  )
}

function AccountMessages({ notice, error }: { notice: string | null; error: string | null }) {
  return (
    <>
      {notice && <p className="success-message" role="status">{notice}</p>}
      {error && <p className="field-message" role="alert">{error}</p>}
    </>
  )
}

function SyncIndicator({ status, message }: { status: SyncStatus; message: string | null }) {
  const label = status === 'syncing' ? 'Syncing…'
    : status === 'synced' ? 'Saved to account'
      : status === 'offline' ? 'Offline — changes will sync later'
        : status === 'error' ? 'Sync needs attention'
          : 'Ready to sync'
  return <div className={`sync-indicator ${status}`}><span aria-hidden="true" /> <strong>{label}</strong>{message && <small>{message}</small>}</div>
}

async function handleSubmit(
  event: FormEvent,
  mode: FormMode,
  email: string,
  password: string,
  props: Props,
  run: (action: () => Promise<void>) => Promise<void>,
  setNotice: (notice: string | null) => void,
) {
  event.preventDefault()
  await run(async () => {
    if (mode === 'sign-in') await props.onSignIn(email, password)
    else if (mode === 'sign-up') {
      const result = await props.onSignUp(email, password)
      if (result.requiresEmailConfirmation) setNotice('Check your email to verify your account, then return here to sign in.')
    } else {
      await props.onResetRequest(email)
      setNotice('If an account exists for that email, a reset link has been sent.')
    }
  })
}

function switchMode(mode: FormMode, setMode: (mode: FormMode) => void, setNotice: (value: string | null) => void, setError: (value: string | null) => void) {
  setMode(mode)
  setNotice(null)
  setError(null)
}
