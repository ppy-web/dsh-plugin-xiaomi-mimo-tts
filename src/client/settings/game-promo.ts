export const GAME_PROMO_DISMISSED_STORAGE_KEY = 'dsh-xiaomi-mimo-tts:author-game-dismissed'
const listeners = new Set<() => void>()
let fallbackDismissed = false
let useFallback = false
let cachedDismissed: boolean | undefined

function publish(dismissed: boolean): void {
  if (cachedDismissed === dismissed) return
  cachedDismissed = dismissed
  for (const listener of listeners) listener()
}

function getStorage(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage
  } catch {
    return undefined
  }
}

function readStoredDismissed(): boolean {
  try {
    if (useFallback) return fallbackDismissed
    const storage = getStorage()
    return storage ? storage.getItem(GAME_PROMO_DISMISSED_STORAGE_KEY) === 'true' : fallbackDismissed
  } catch {
    return fallbackDismissed
  }
}

function onStorage(event: StorageEvent): void {
  if (event.key === GAME_PROMO_DISMISSED_STORAGE_KEY || event.key === null) publish(readStoredDismissed())
}

export function subscribeGamePromoDismissed(listener: () => void): () => void {
  if (listeners.size === 0 && typeof window !== 'undefined') {
    cachedDismissed = readStoredDismissed()
    window.addEventListener('storage', onStorage)
  }
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      cachedDismissed = undefined
      if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage)
    }
  }
}

export function readGamePromoDismissed(): boolean {
  return cachedDismissed ?? readStoredDismissed()
}

export function dismissGamePromo(): void {
  fallbackDismissed = true
  try {
    const storage = getStorage()
    storage?.setItem(GAME_PROMO_DISMISSED_STORAGE_KEY, 'true')
    useFallback = !storage
  } catch {
    useFallback = true
  }
  if (listeners.size > 0) publish(true)
}
