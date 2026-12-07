import type { Conversation, Message, PublicUser } from './types'

export interface ChatState {
  conversations: Conversation[]
  users: PublicUser[]
  activeConversationId: string | null
  messages: Message[]
  messagesLoaded: boolean
  conversationsStatus: 'idle' | 'loading'
  messagesStatus: 'idle' | 'loading'
  usersStatus: 'idle' | 'loading'
  conversationsError: string | null
  messagesError: string | null
  usersError: string | null
}
