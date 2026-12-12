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
  /** True when this message travelled as an E2EE envelope. */
  encrypted?: boolean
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
}

export interface ActiveConversation {
  id: string
  messages: Message[]
  loading: boolean
  loaded: boolean
  error: string | null
}
