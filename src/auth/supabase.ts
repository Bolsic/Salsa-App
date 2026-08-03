import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()

export const accountBackendConfigured = Boolean(url && publishableKey)
export let accountBackendConfigurationError: string | null = null
export let supabase: SupabaseClient | null = null

if (accountBackendConfigured) {
  try {
    supabase = createClient(url!, publishableKey!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  } catch (error) {
    accountBackendConfigurationError = error instanceof Error ? error.message : 'Invalid account service configuration.'
  }
}

export function accountRedirectUrl(query = ''): string {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin)
  url.search = query
  return url.toString()
}
