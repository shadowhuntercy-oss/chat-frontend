import { apiRequest } from './http'

export type PushSubscriptionKeysDto = {
  p256dh: string
  auth: string
}

export type PushSubscriptionDto = {
  endpoint: string
  expirationTime: number | null
  keys: PushSubscriptionKeysDto
}

export function subscribePush(subscription: PushSubscriptionDto, token?: string | null) {
  return apiRequest<{ ok: boolean }>(
    '/push/subscribe',
    { method: 'POST', body: JSON.stringify({ subscription }) },
    token,
  )
}

export function unsubscribePush(endpoint: string, token?: string | null) {
  return apiRequest<{ ok: boolean }>(
    '/push/unsubscribe',
    { method: 'POST', body: JSON.stringify({ endpoint }) },
    token,
  )
}
