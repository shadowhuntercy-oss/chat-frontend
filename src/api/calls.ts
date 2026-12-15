import { apiRequest } from './http'
import { API_ROUTES } from './endpoints'
import type { CallSignalType } from './types'

export function sendCallSignal(
  body: {
    conversationId: string
    toUserId: string
    type: CallSignalType
    payload?: unknown
  },
  token?: string | null,
) {
  return apiRequest<{ ok: true }>(
    API_ROUTES.callSignal,
    { method: 'POST', body: JSON.stringify(body) },
    token,
  )
}
