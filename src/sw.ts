/// <reference lib="webworker" />

import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching'
import badgeUrl from './assets/badge.png?no-inline'

declare const self: ServiceWorkerGlobalScope

// `registerType: 'autoUpdate'` only adds these for the `generateSW` strategy.
// With `injectManifest` we must opt in ourselves; otherwise a new worker can
// stay in "waiting" on an installed Android PWA and keep showing notifications
// with the old options (e.g. the opaque old badge icon).
self.addEventListener('install', () => {
  self.skipWaiting()
})
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)

self.addEventListener('push', (event: PushEvent) => {
  const data = (() => {
    try {
      return event.data ? (event.data.json() as any) : {}
    } catch {
      return {}
    }
  })()

  const title = typeof data?.title === 'string' ? data.title : 'New message'
  const body = typeof data?.body === 'string' ? data.body : 'You have a new message'
  const url = typeof data?.url === 'string' ? data.url : '/messages'
  const conversationId = typeof data?.conversationId === 'string' ? data.conversationId : undefined

  event.waitUntil(
    self.registration.showNotification(
      title,
      {
        body,
        icon: '/pwa-192x192.png',
        badge: badgeUrl,
        tag: conversationId ? `chat-${conversationId}` : 'chat',
        data: { url, conversationId },
        vibrate: [200, 100, 200],
      } as NotificationOptions & { vibrate?: number[] },
    )
  )
})

self.addEventListener('notificationclick', (event: NotificationEvent) => {
  event.notification.close()
  const url = (event.notification.data as { url?: string } | undefined)?.url ?? '/messages'

  event.waitUntil(
    (async () => {
      const allClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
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
    })()
  )
})
