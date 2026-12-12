import { apiRequest } from './http'
import type {
  AuthResponse,
  ConversationResponse,
  DevicePublicKey,
  MarkReadResponse,
  MessagePageResponse,
  MessageResponse,
  PublicKeysResponse,
  UserListResponse,
} from './types'

export const API_ROUTES = {
  health: '/health',
  register: '/auth/register',
  login: '/auth/login',
  users: '/users',
  deviceKey: '/users/me/device-key',
  publicKeys: '/users/public-keys',
  conversations: '/conversations',
  userConversations: (userId: string) => `/users/${encodeURIComponent(userId)}/conversations`,
  messages: (conversationId: string) =>
    `/conversations/${encodeURIComponent(conversationId)}/messages`,
  read: (conversationId: string) =>
    `/conversations/${encodeURIComponent(conversationId)}/read`,
} as const

export function health(token?: string | null) {
  return apiRequest<{ status?: string }>(API_ROUTES.health, {}, token)
}

export function register(
  body: { username: string; email: string; password: string },
  token?: string | null,
) {
  return apiRequest<AuthResponse>(
    API_ROUTES.register,
    { method: 'POST', body: JSON.stringify(body) },
    token,
  )
}

export function login(
  body: { email: string; password: string },
  token?: string | null,
) {
  return apiRequest<AuthResponse>(
    API_ROUTES.login,
    { method: 'POST', body: JSON.stringify(body) },
    token,
  )
}

export function listUsers(token?: string | null) {
  return apiRequest<UserListResponse>(`${API_ROUTES.users}?limit=100`, {}, token)
}

type ConversationsPayload =
  | ConversationResponse[]
  | { conversations?: ConversationResponse[]; items?: ConversationResponse[] }

export async function listConversationsForUser(
  userId: string,
  token?: string | null,
): Promise<ConversationResponse[]> {
  const response = await apiRequest<ConversationsPayload>(
    API_ROUTES.userConversations(userId),
    {},
    token,
  )

  if (Array.isArray(response)) return response
  const conversations = response?.conversations ?? response?.items
  if (Array.isArray(conversations)) return conversations

  throw new Error(
    'Unexpected conversations response from the server (expected an array).',
  )
}

export function createConversation(
  body: { channelId: string; participantIds: string[] },
  token?: string | null,
) {
  return apiRequest<ConversationResponse>(
    API_ROUTES.conversations,
    { method: 'POST', body: JSON.stringify(body) },
    token,
  )
}

export async function listMessagesPage(
  conversationId: string,
  params: { limit?: number; cursor?: string | null } = {},
  token?: string | null,
): Promise<MessagePageResponse> {
  const search = new URLSearchParams()
  search.set('limit', String(params.limit ?? 50))
  if (params.cursor) search.set('cursor', params.cursor)
  const response = await apiRequest<MessagePageResponse | MessageResponse[]>(
    `${API_ROUTES.messages(conversationId)}?${search.toString()}`,
    {},
    token,
  )

  // Tolerate a pre-pagination server that still returns a bare array.
  if (Array.isArray(response)) {
    return { messages: response, nextCursor: null }
  }
  if (Array.isArray(response?.messages)) {
    return {
      messages: response.messages,
      nextCursor: response.nextCursor ?? null,
    }
  }

  throw new Error(
    'Unexpected messages response from the server (expected a message page).',
  )
}

export function sendMessage(
  conversationId: string,
  body: { content: string; encrypted?: boolean },
  token?: string | null,
) {
  return apiRequest<MessageResponse>(
    API_ROUTES.messages(conversationId),
    { method: 'POST', body: JSON.stringify(body) },
    token,
  )
}

/** Register this device's E2EE public key. */
export function registerDeviceKey(
  body: DevicePublicKey,
  token?: string | null,
) {
  return apiRequest<{ deviceKeys: DevicePublicKey[] }>(
    API_ROUTES.deviceKey,
    { method: 'PUT', body: JSON.stringify(body) },
    token,
  )
}

/** Fetch participants' device public keys in bulk. Public key material only. */
export function getPublicKeys(userIds: string[], token?: string | null) {
  return apiRequest<PublicKeysResponse>(
    API_ROUTES.publicKeys,
    { method: 'POST', body: JSON.stringify({ userIds }) },
    token,
  )
}

export function markConversationRead(
  conversationId: string,
  body: { lastReadAt?: string },
  token?: string | null,
) {
  return apiRequest<MarkReadResponse>(
    API_ROUTES.read(conversationId),
    { method: 'POST', body: JSON.stringify(body) },
    token,
  )
}
