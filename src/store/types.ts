import type { LinkPreview, MessageAttachment } from '../api/types'

export interface PublicUser {
  id: string
  name: string
  email: string
}

/**
 * Local delivery state for optimistic messages. Server messages leave this
 * undefined.
 */
export type MessageStatus = 'pending' | 'failed'

export interface Message {
  id: string
  conversationId: string
  senderId: string
  senderName: string
  text: string
  timestamp: string
  status?: MessageStatus
  /**
   * True when the text is protected on this device. Locally encrypted text is
   * stored with a `lenc:v1:` prefix; older plaintext rows (including messages
   * that arrived as E2EE envelopes before local protection existed) keep this
   * flag without the prefix and are read as-is.
   */
  encrypted?: boolean
  /** Image stored in S3 and cached locally; the bytes are E2EE. */
  attachment?: MessageAttachment
  /** Link metadata fetched when the message was composed. */
  linkPreview?: LinkPreview
  /**
   * Raw AES-GCM key for the attachment bytes. It arrives inside the E2EE
   * message envelope, is sealed at rest like text, and is never sent back to
   * the server.
   */
  attachmentKey?: string
}

export interface Conversation {
  id: string
  channelId: string
  title: string
  participants: string[]
  participantNames: string[]
  lastMessage: string
  lastMessageId?: string
  unread: number
  createdAt: string
  updatedAt: string
  /** True when `lastMessage` is encrypted at rest in the local database. */
  encrypted?: boolean
}

export interface ActiveConversation {
  id: string
  messages: Message[]
  loading: boolean
  loaded: boolean
  error: string | null
}
