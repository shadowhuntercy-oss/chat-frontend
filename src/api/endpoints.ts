import { apiRequest } from './http'
import type {
  AttachmentUploadResponse,
  AttachmentUrlResponse,
  AuthResponse,
  BulkSendMessageItem,
  BulkSendMessageResponse,
  ConversationResponse,
  DevicePublicKey,
  LinkPreview,
  MarkReadResponse,
  MessageAttachment,
  MessagePageResponse,
  MessageResponse,
  PublicKeysResponse,
  UserSummary,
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
  message: (conversationId: string, messageId: string) =>
    `/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`,
  messagesBulk: '/messages/bulk',
  linkPreview: '/link-preview',
  attachmentUpload: (conversationId: string) =>
    `/conversations/${encodeURIComponent(conversationId)}/attachments`,
  attachmentUrl: (conversationId: string, messageId: string) =>
    `/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/attachment`,
  read: (conversationId: string) =>
    `/conversations/${encodeURIComponent(conversationId)}/read`,
  callSignal: '/calls/signal',
} as const

export function health(token?: string | null) {
  return apiRequest<{ status?: string }>(API_ROUTES.health, {}, token)
}

/** Resolve Open Graph/Twitter metadata for a link before sending it. */
export function fetchLinkPreview(url: string, token?: string | null) {
  const search = new URLSearchParams()
  search.set('url', url)
  return apiRequest<LinkPreview>(
    `${API_ROUTES.linkPreview}?${search.toString()}`,
    {},
    token,
  )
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

type UsersPayload =
  | UserSummary[]
  | { users?: UserSummary[]; items?: UserSummary[] }

export async function listUsers(
  token?: string | null,
): Promise<UserSummary[]> {
  const response = await apiRequest<UsersPayload>(
    `${API_ROUTES.users}?limit=100`,
    {},
    token,
  )

  if (Array.isArray(response)) return response
  const users = response?.users ?? response?.items
  if (Array.isArray(users)) return users

  throw new Error(
    'Unexpected users response from the server (expected an array).',
  )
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

/** Fetch one stored message (used by the service worker for notifications). */
export function getMessage(
  conversationId: string,
  messageId: string,
  token?: string | null,
) {
  return apiRequest<MessageResponse>(
    API_ROUTES.message(conversationId, messageId),
    {},
    token,
  )
}

export function sendMessage(
  conversationId: string,
  body: {
    content: string
    encrypted?: boolean
    attachment?: MessageAttachment
    linkPreview?: LinkPreview
  },
  token?: string | null,
) {
  return apiRequest<MessageResponse>(
    API_ROUTES.messages(conversationId),
    { method: 'POST', body: JSON.stringify(body) },
    token,
  )
}

/**
 * Send several queued messages in one request, preserving the order of the
 * supplied array. Used by the offline outbox when connectivity returns.
 */
export function sendMessagesBulk(
  messages: BulkSendMessageItem[],
  token?: string | null,
) {
  return apiRequest<BulkSendMessageResponse>(
    API_ROUTES.messagesBulk,
    { method: 'POST', body: JSON.stringify({ messages }) },
    token,
  )
}

/** Get a short-lived presigned PUT URL for a new image attachment. */
export function requestAttachmentUpload(
  conversationId: string,
  body: { mimeType: string; size: number },
  token?: string | null,
) {
  return apiRequest<AttachmentUploadResponse>(
    API_ROUTES.attachmentUpload(conversationId),
    { method: 'POST', body: JSON.stringify(body) },
    token,
  )
}

/** Get a short-lived presigned GET URL for an existing message attachment. */
export function getAttachmentUrl(
  conversationId: string,
  messageId: string,
  token?: string | null,
) {
  return apiRequest<AttachmentUrlResponse>(
    API_ROUTES.attachmentUrl(conversationId, messageId),
    {},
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
export async function getPublicKeys(
  userIds: string[],
  token?: string | null,
): Promise<PublicKeysResponse> {
  const response = await apiRequest<PublicKeysResponse | null>(
    API_ROUTES.publicKeys,
    { method: 'POST', body: JSON.stringify({ userIds }) },
    token,
  )

  if (
    response &&
    typeof response === 'object' &&
    response.keys &&
    typeof response.keys === 'object'
  ) {
    return response
  }

  throw new Error(
    'Unexpected public keys response from the server (expected a key map).',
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
