/// <reference lib="webworker" />

import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching'
import badgeUrl from './assets/badge.png?no-inline'
import type {
  LinkPreview,
  MessageAttachment,
  RealtimeMessagePayload,
} from './api/types'
import { decryptMessage } from './crypto/e2ee'
import { isLocalEncryptionConfigured } from './crypto/localEncryption'
import { openChatDatabase } from './db/db'
import { saveIncomingMessage } from './sync/localDb'
import { loadSession, saveSession } from './sync/session'
import { syncAll } from './sync/sync'
import { getMessage, fetchLinkPreview as fetchLinkPreviewFromApi } from './api/endpoints'

declare const self: ServiceWorkerGlobalScope

// With `injectManifest`, `registerType: "autoUpdate"` does not inject
// skipWaiting/clientsClaim for us (it only does for generateSW). Without these,
// an installed PWA keeps the old waiting worker active and serves a stale
// precached bundle (including outdated sync/migration code) until every tab is
// closed.
self.skipWaiting()

cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)

const BACKGROUND_SYNC_TAG = 'chat-sync'

interface PushData {
  title?: string
  body?: string
  url?: string
  conversationId?: string
  senderId?: string
  senderName?: string
  messageId?: string
  content?: string
  encrypted?: boolean
  attachment?: MessageAttachment
  linkPreview?: LinkPreview
  createdAt?: string
}

function parsePushData(event: PushEvent): PushData {
  try {
    return event.data ? (event.data.json() as PushData) : {}
  } catch {
    return {}
  }
}

/**
 * Open the shared IndexedDB database (running any pending schema migrations)
 * and pull the user's conversations. Called while the SW activates and from
 * Background Sync, so the local database is ready before the UI opens.
 */
async function runBackgroundSync(): Promise<void> {
  await openChatDatabase()
  // The passcode-derived local data key only exists in a page, so the service
  // worker cannot write encrypted rows. The page syncs once it is unlocked.
  if (await isLocalEncryptionConfigured()) return
  const session = await loadSession()
  if (!session) return
  await syncAll(session)
}

async function fetchLinkPreview(url: string): Promise<LinkPreview | undefined> {
  try {
    const session = await loadSession()
    const preview = await fetchLinkPreviewFromApi(url, session?.token ?? undefined)
    return preview
  } catch {
    return undefined
  }
}

/** Store a message delivered by push so it is available before the next sync. */
async function storePushedMessage(data: PushData): Promise<void> {
  if (
    !data.conversationId ||
    !data.senderId ||
    !data.messageId ||
    typeof data.content !== 'string' ||
    !data.createdAt
  ) {
    return
  }

  // Fetch link preview if URL is present, before storing to DB
  let linkPreview: LinkPreview | undefined
  if (data.url) {
    linkPreview = await fetchLinkPreview(data.url)
  }

  const session = await loadSession()
  if (!session) return
  // Without the passcode-derived key the SW cannot encrypt the new row. Let the
  // notification through and cache the message during the next unlocked sync.
  if (await isLocalEncryptionConfigured()) return

  const payload: RealtimeMessagePayload = {
    conversationId: data.conversationId,
    messageId: data.messageId,
    senderId: data.senderId,
    senderName: data.senderName,
    content: data.content,
    encrypted: data.encrypted,
    ...(data.attachment ? { attachment: data.attachment } : {}),
    ...(linkPreview ? { linkPreview } : {}),
    createdAt: data.createdAt,
  }
  await saveIncomingMessage(payload, session.userId, null, session.token)
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Take over open tabs so they use this bundle instead of the old worker's
      // precached assets.
      await self.clients.claim()
      // Dexie runs the schema migrations the first time it is opened in the SW.
      await openChatDatabase()
      await runBackgroundSync()
    })().catch((error) => {
      console.warn('[sw] initial sync failed', error)
    }),
  )
})

self.addEventListener('sync', (event) => {
  // `SyncEvent` is not in every TypeScript lib version, so narrow it locally.
  const syncEvent = event as Event & {
    tag?: string
    waitUntil(promise: Promise<unknown>): void
  }
  if (syncEvent.tag !== BACKGROUND_SYNC_TAG) return
  syncEvent.waitUntil(
    runBackgroundSync().catch((error) => {
      console.warn('[sw] background sync failed', error)
    }),
  )
})

self.addEventListener('message', (event) => {
  const data = event.data as
    | { type?: string; session?: { userId?: string; token?: string } }
    | undefined

  if (data?.type === 'chat-session' && data.session?.userId && data.session.token) {
    event.waitUntil(
      saveSession({ userId: data.session.userId, token: data.session.token }),
    )
  }

  if (data?.type === 'chat-sync') {
    event.waitUntil(
      runBackgroundSync().catch((error) => {
        console.warn('[sw] requested sync failed', error)
      }),
    )
  }
})

/**
 * Show readable text for encrypted messages without ever putting ciphertext or
 * plaintext in the push payload. The SW fetches the stored envelope with its
 * session token and decrypts it locally; failures keep the server's generic
 * notification body.
 */
async function resolveNotificationBody(
  data: PushData,
  fallback: string,
): Promise<string> {
  try {
    const session = await loadSession()
    if (!session) return fallback

    let content = data.content
    if (
      data.encrypted &&
      data.conversationId &&
      data.messageId &&
      typeof content !== 'string'
    ) {
      const stored = await getMessage(
        data.conversationId,
        data.messageId,
        session.token,
      )
      if (stored.encrypted && typeof stored.content === 'string') {
        content = stored.content
      }
    }

    if (!data.encrypted || typeof content !== 'string') return fallback

    const plaintext = await decryptMessage({
      content,
      conversationId: data.conversationId ?? '',
      senderId: data.senderId ?? '',
      currentUserId: session.userId,
      token: session.token,
    })

    if (plaintext == null) return fallback

    const trimmed = plaintext.trim()
    if (!trimmed) return data.attachment ? '📷 Photo' : fallback
    return trimmed.length > 120 ? `${trimmed.slice(0, 117)}...` : trimmed
  } catch {
    return fallback
  }
}

self.addEventListener('push', (event: PushEvent) => {
  const data = parsePushData(event)

  const title = typeof data?.title === 'string' ? data.title : 'New message'
  const fallbackBody =
    typeof data?.body === 'string' ? data.body : 'You have a new message'
  const conversationId =
    typeof data?.conversationId === 'string' ? data.conversationId : undefined
  // A shared tag per conversation makes each new message replace the previous
  // notification. Give every push its own tag so messages stack instead.
  const messageKey =
    data.messageId ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
  const notificationTag = `chat-${conversationId ?? 'general'}-${messageKey}`
  const timestamp = data.createdAt ? Date.parse(data.createdAt) : NaN

  event.waitUntil(
    (async () => {
      try {
        await storePushedMessage(data)
      } catch (error) {
        console.warn('[sw] failed to store pushed message', error)
      }

      const body = await resolveNotificationBody(data, fallbackBody)

      const linkPreview = data.linkPreview
        ? data.linkPreview
        : await (data.url
            ? fetchLinkPreview(data.url)
            : undefined)

      await self.registration.showNotification(title, {
        body,
        icon: '/pwa-192x192.png',
        badge: badgeUrl,
        tag: notificationTag,
        renotify: false,
        vibrate: [200, 100, 200],
        data: {
          url: data.url,
          conversationId,
          messageId: data.messageId,
          ...(linkPreview ? { linkPreview } : {}),
        },
        ...(Number.isFinite(timestamp) ? { timestamp } : {}),
      } as NotificationOptions & { data?: { url?: string; conversationId?: string; messageId?: string; linkPreview?: LinkPreview } })
    })(),
  )
})

self.addEventListener('notificationclick', (event: NotificationEvent) => {
  event.notification.close()
  const url =
    (event.notification.data as { url?: string } | undefined)?.url ?? '/messages'

  event.waitUntil(
    (async () => {
      const allClients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      })
      for (const client of allClients) {
        if ('focus' in client) {
          await client.focus()
          if ('navigate' in client) {
            try {
              await (client as WindowClient).navigate(url)
            } catch {
              // ignore
            }
          }
          return
        }
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow(url)
      }
    })(),
  )
})
