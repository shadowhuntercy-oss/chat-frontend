import { apiRequest } from './http'
import type {
  AuthResponse,
  ConversationResponse,
  MarkReadResponse,
  MessageResponse,
  UserListResponse,
} from './types'

export const API_ROUTES = {
  health: '/health',
  register: '/auth/register',
  login: '/auth/login',
  users: '/users',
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

export function listConversationsForUser(userId: string, token?: string | null) {
  return apiRequest<ConversationResponse[]>(
    API_ROUTES.userConversations(userId),
    {},
    token,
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

export function listMessages(conversationId: string, token?: string | null) {
  return apiRequest<MessageResponse[]>(API_ROUTES.messages(conversationId), {}, token)
}

export function sendMessage(
  conversationId: string,
  body: { content: string },
  token?: string | null,
) {
  return apiRequest<MessageResponse>(
    API_ROUTES.messages(conversationId),
    { method: 'POST', body: JSON.stringify(body) },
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
