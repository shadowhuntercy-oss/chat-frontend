import { useCallback, useEffect, useRef, useState } from 'react'
import { saveSession, type ChatSession } from './session'
import { readLastSyncedAt, syncAll } from './sync'

const BACKGROUND_SYNC_TAG = 'chat-sync'

interface UseChatSyncOptions {
  userId?: string | null
  token?: string | null
  activeConversationId?: string | null
  /**
   * False while local message protection is locked: there is no key in memory,
   * so syncing would fail when it tried to write the pulled messages.
   */
  enabled?: boolean
}

async function registerBackgroundSync(): Promise<void> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return

  try {
    const registration = await navigator.serviceWorker.ready
    const manager = (
      registration as ServiceWorkerRegistration & {
        sync?: { register(tag: string): Promise<void> }
      }
    ).sync
    await manager?.register(BACKGROUND_SYNC_TAG)
  } catch {
    // Background Sync is Chromium-only. The page's `online` handler is the
    // cross-browser fallback and still runs the same sync.
  }
}

/**
 * Keeps the Dexie local database in sync with the API:
 * - on mount (initial backfill / app setup)
 * - when the browser comes back online
 * - via the Background Sync API (when available) so the service worker can
 *   finish a sync even if the page has been closed.
 */
export function useChatSync({
  userId,
  token,
  activeConversationId,
  enabled = true,
}: UseChatSyncOptions) {
  const [online, setOnline] = useState(
    () => typeof navigator === 'undefined' || navigator.onLine,
  )
  const [syncing, setSyncing] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const activeIdRef = useRef(activeConversationId)

  useEffect(() => {
    activeIdRef.current = activeConversationId
  }, [activeConversationId])

  const syncNow = useCallback(async () => {
    if (!userId || !token || !enabled) return
    if (typeof navigator !== 'undefined' && !navigator.onLine) return

    setSyncing(true)
    setSyncError(null)
    try {
      await syncAll(
        { userId, token },
        { activeConversationId: activeIdRef.current },
      )
    } catch (error) {
      setSyncError(
        error instanceof Error ? error.message : 'Unable to sync messages.',
      )
    } finally {
      setSyncing(false)
    }
  }, [userId, token, enabled])

  // Mirror the session into IndexedDB for the service worker.
  useEffect(() => {
    if (!userId || !token) return

    const session: ChatSession = { userId, token }
    void saveSession(session)
      .then(() => {
        navigator.serviceWorker?.controller?.postMessage({
          type: 'chat-session',
          session,
        })
      })
      .catch(() => {
        // A read-only/private-mode IndexedDB must not break the page.
      })
  }, [userId, token])

  useEffect(() => {
    if (!userId || !token || !enabled) return

    // Offline-first: render from Dexie. Only hydrate from the API when this
    // device has never completed a sync; later visits read local data and rely
    // on manual refresh / online reconnect / service-worker sync.
    void (async () => {
      const lastSyncedAt = await readLastSyncedAt(userId)
      if (!lastSyncedAt) {
        await syncNow()
      }
    })()

    const handleOnline = () => {
      setOnline(true)
      void syncNow()
    }
    const handleOffline = () => {
      setOnline(false)
      // Ask the service worker to retry when connectivity returns, even if the
      // page is closed by then.
      void registerBackgroundSync()
    }

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [userId, token, enabled, syncNow])

  return { online, syncing, syncError, syncNow }
}
