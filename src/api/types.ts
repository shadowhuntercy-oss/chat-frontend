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
  deviceKeys?: DevicePublicKey[]
}

export interface DevicePublicKey {
  deviceId: string
  /** ECDH P-256 public key encoded as a JWK JSON string. */
  publicKey: string
}

export interface PublicKeysResponse {
  keys: Record<string, DevicePublicKey[]>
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
  lastMessageId?: string
  unreadMessage?: Record<string, number>
  createdAt: string
  updatedAt?: string
}

export interface MessageAttachment {
  /** S3 object key. */
  key: string
  mimeType: string
  /** Size in bytes of the stored (possibly encrypted) object. */
  size: number
  width?: number
  height?: number
  /** Base64 AES-GCM IV when the object bytes are encrypted. */
  iv?: string
  encrypted?: boolean
  /** Local-only id used while an offline attachment waits to be uploaded. */
  localId?: string
}

export interface AttachmentUploadResponse {
  key: string
  uploadUrl: string
  expiresIn: number
  headers?: Record<string, string>
}

export interface AttachmentUrlResponse {
  url: string
  expiresIn: number
  mimeType: string
}

/** Metadata resolved by GET /link-preview and stored with a message. */
export interface LinkPreview {
  url: string
  title?: string
  description?: string
  image?: string
  siteName?: string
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
  /** True when `content` is a client-side encrypted envelope. */
  encrypted?: boolean
  attachment?: MessageAttachment
  linkPreview?: LinkPreview
  createdAt: string
}

/** One queued message in a bulk offline flush. */
export interface BulkSendMessageItem {
  conversationId: string
  content: string
  encrypted?: boolean
  attachment?: MessageAttachment
  linkPreview?: LinkPreview
  /** Client-side id echoed back so the outbox can match acknowledgements. */
  clientMessageId?: string
  /** Original compose time; the server persists it to preserve ordering. */
  createdAt?: string
}

export interface BulkSendMessageResponse {
  messages: Array<MessageResponse & { clientMessageId?: string }>
}

export interface MessagePageResponse {
  /** Newest-first page. */
  messages: MessageResponse[]
  /** Opaque cursor for the next (older) page, or null when exhausted. */
  nextCursor: string | null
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
  /** Included by push notifications; realtime payloads can omit it. */
  senderName?: string
  content: string
  /** True when `content` is a client-side encrypted envelope. */
  encrypted?: boolean
  attachment?: MessageAttachment
  linkPreview?: LinkPreview
  createdAt: string
}

/** Payload published when the current user is added to a new conversation. */
export type RealtimeConversationPayload = ConversationResponse

export type CallSignalType =
  | 'call-invite'
  | 'call-accept'
  | 'call-reject'
  | 'call-cancel'
  | 'call-end'
  | 'offer'
  | 'answer'
  | 'ice-candidate'

export interface RealtimeCallPayload {
  conversationId: string
  fromUserId: string
  toUserId: string
  type: CallSignalType
  payload?: unknown
  sentAt: string
}
