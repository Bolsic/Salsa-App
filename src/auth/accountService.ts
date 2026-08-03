import type { User } from '@supabase/supabase-js'
import { accountRedirectUrl, supabase } from './supabase'

export interface SignUpResult {
  user: User | null
  requiresEmailConfirmation: boolean
}

export async function signUpWithPassword(email: string, password: string): Promise<SignUpResult> {
  const client = requireClient()
  const { data, error } = await client.auth.signUp({
    email: email.trim(),
    password,
    options: { emailRedirectTo: accountRedirectUrl() },
  })
  if (error) throw error
  return { user: data.user, requiresEmailConfirmation: data.session === null }
}

export async function signInWithPassword(email: string, password: string): Promise<void> {
  const { error } = await requireClient().auth.signInWithPassword({ email: email.trim(), password })
  if (error) throw error
}

export async function sendPasswordReset(email: string): Promise<void> {
  const { error } = await requireClient().auth.resetPasswordForEmail(email.trim(), {
    redirectTo: accountRedirectUrl('reset-password=1'),
  })
  if (error) throw error
}

export async function updatePassword(password: string): Promise<void> {
  const { error } = await requireClient().auth.updateUser({ password })
  if (error) throw error
  const url = new URL(window.location.href)
  url.searchParams.delete('reset-password')
  window.history.replaceState({}, '', url)
}

export async function signOut(): Promise<void> {
  const { error } = await requireClient().auth.signOut({ scope: 'local' })
  if (error) throw error
}

function requireClient() {
  if (!supabase) throw new Error('Account service is not configured for this deployment.')
  return supabase
}
