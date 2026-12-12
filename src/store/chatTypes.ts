import type { PublicUser } from './types'

export interface ChatState {
  users: PublicUser[]
  activeConversationId: string | null
  usersStatus: 'idle' | 'loading'
  conversationsError: string | null
  messagesError: string | null
  usersError: string | null
}
