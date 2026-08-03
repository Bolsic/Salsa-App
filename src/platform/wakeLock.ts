export type WakeLockResult = 'active' | 'unsupported' | 'denied'

let sentinel: WakeLockSentinel | null = null

export async function requestPracticeWakeLock(): Promise<WakeLockResult> {
  if (!('wakeLock' in navigator)) return 'unsupported'
  try {
    sentinel = await navigator.wakeLock.request('screen')
    sentinel.addEventListener('release', () => { sentinel = null }, { once: true })
    return 'active'
  } catch {
    sentinel = null
    return 'denied'
  }
}

export async function releasePracticeWakeLock(): Promise<void> {
  const current = sentinel
  sentinel = null
  await current?.release()
}

