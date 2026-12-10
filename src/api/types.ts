export interface AuthUserResponse {
  PK: string
  SK: string
  username: string
  email: string
  createdAt: string
}

export interface AuthResponse {
  user: AuthUserResponse
  token: string
}

export interface UserSummary {
  PK: string
  SK: string
  username: string
  email: string
  createdAt: string
}

export interface UserListResponse {
  users: UserSummary[]
  total: number
  limit: number
  offset: number
}

export interface ConversationResponse {
  PK: string
  SK: string
  channelId: string
  participants: string[]
  participantNames: string[]
  lastMessage: string
  unreadMessage?: Record<string, number>
  createdAt: string
}

export interface MessageResponse {
  PK: string
  SK: string
  conversationId: string
  // The backend model uses senderId; its published response schema calls it sender.
  // Accept both so the UI works with either version.
  senderId?: string
  sender?: string
  content: string
  createdAt: string
}

export interface MarkReadResponse {
  conversationId: string
  unread: number
}

/** Payload published by the serverless API on a user's Pusher channel. */
export interface RealtimeMessagePayload {
  conversationId: string
  messageId: string
  senderId: string
  content: string
  createdAt: string
}

/** Payload published when the current user is added to a new conversation. */
export type RealtimeConversationPayload = ConversationResponse
