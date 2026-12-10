import { createAsyncThunk, createSlice } from '@reduxjs/toolkit'
import type { PayloadAction } from '@reduxjs/toolkit'
import {
  createConversation as createConversationApi,
  listConversationsForUser,
  listMessages,
  listUsers,
  markConversationRead as markConversationReadApi,
  sendMessage as sendMessageApi,
} from '../../api/endpoints'
import { ApiError } from '../../api/http'
import type {
  ConversationResponse,
  MessageResponse,
  RealtimeConversationPayload,
  RealtimeMessagePayload,
} from '../../api/types'
import type { ChatState } from '../chatTypes'
import type { Conversation, Message, PublicUser } from '../types'

interface AuthSliceState {
  auth: { currentUser: { id: string } | null; token: string | null }
}

interface ChatSliceState {
  chat: ChatState
}

const initialState: ChatState = {
  conversations: [],
  users: [],
  activeConversationId: null,
  messages: [],
  messagesLoaded: false,
  conversationsStatus: 'idle',
  messagesStatus: 'idle',
  usersStatus: 'idle',
  conversationsError: null,
  messagesError: null,
  usersError: null,
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error && error.message) return error.message
  return fallback
}

function idFromPk(pk: string, prefix: string): string {
  return pk.startsWith(prefix) ? pk.slice(prefix.length) : pk
}

function otherParticipantIndex(conversation: ConversationResponse, currentUserId: string) {
  const index = conversation.participants.findIndex(
    (participantId) => participantId !== currentUserId,
  )
  return index >= 0 ? index : 0
}

function mapConversation(
  response: ConversationResponse,
  currentUserId: string,
): Conversation {
  const index = otherParticipantIndex(response, currentUserId)
  const unread = response.unreadMessage?.[currentUserId] ?? 0
  return {
    id: idFromPk(response.PK, 'CONVERSATION#'),
    channelId: response.channelId,
    title: response.participantNames[index] || response.channelId,
    participants: response.participants,
    participantNames: response.participantNames,
    lastMessage: response.lastMessage || '',
    unread,
    createdAt: response.createdAt,
    updatedAt: response.createdAt,
  }
}

function senderNameFor(
  conversation: Conversation | undefined,
  senderId: string,
): string {
  if (!conversation) return senderId
  const index = conversation.participants.indexOf(senderId)
  return index >= 0 ? conversation.participantNames[index] || senderId : senderId
}

function mapMessage(
  response: MessageResponse,
  conversation: Conversation | undefined,
): Message {
  return {
    id: idFromPk(response.SK, 'MESSAGE#'),
    conversationId: response.conversationId,
    senderId: response.senderId ?? response.sender ?? '',
    senderName: senderNameFor(
      conversation,
      response.senderId ?? response.sender ?? '',
    ),
    text: response.content,
    timestamp: response.createdAt,
  }
}

function sortByRecent(conversations: Conversation[]) {
  conversations.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

function mergeConversations(
  previous: Conversation[],
  incoming: Conversation[],
  activeId: string | null,
): Conversation[] {
  const merged = incoming.map((conversation) => {
    const prior = previous.find((item) => item.id === conversation.id)
    if (!prior) return conversation

    return {
      ...conversation,
      updatedAt:
        prior.updatedAt > conversation.updatedAt
          ? prior.updatedAt
          : conversation.updatedAt,
      lastMessageId: prior.lastMessageId,
      // Mark-read is synced with the server by the message page; keep the
      // open conversation clean while that request is in flight.
      unread: conversation.id === activeId ? 0 : conversation.unread,
    }
  })
  sortByRecent(merged)
  return merged
}

function upsertMessage(messages: Message[], message: Message) {
  const existing = messages.findIndex((candidate) => candidate.id === message.id)
  if (existing >= 0) {
    messages[existing] = message
    return
  }
  messages.push(message)
  messages.sort((a, b) => a.timestamp.localeCompare(b.timestamp))
}

export const loadConversations = createAsyncThunk<
  Conversation[],
  void,
  { state: AuthSliceState & ChatSliceState; rejectValue: string }
>('chat/loadConversations', async (_, { getState, rejectWithValue }) => {
  const { currentUser, token } = getState().auth
  if (!currentUser || !token) {
    return rejectWithValue('Sign in to load conversations.')
  }

  try {
    const conversations = await listConversationsForUser(currentUser.id, token)
    const mapped = conversations.map((conversation) =>
      mapConversation(conversation, currentUser.id),
    )
    sortByRecent(mapped)
    return mapped
  } catch (error) {
    return rejectWithValue(errorMessage(error, 'Unable to load conversations.'))
  }
})

export const loadUsers = createAsyncThunk<
  PublicUser[],
  void,
  { state: AuthSliceState & ChatSliceState; rejectValue: string }
>('chat/loadUsers', async (_, { getState, rejectWithValue }) => {
  const token = getState().auth.token
  try {
    const response = await listUsers(token)
    return response.users.map((user) => ({
      id: userIdFromPk(user.PK),
      name: user.username,
      email: user.email,
    }))
  } catch (error) {
    return rejectWithValue(errorMessage(error, 'Unable to load users.'))
  }
})

function userIdFromPk(pk: string): string {
  return pk.replace(/^USER#/, '')
}

export const createConversation = createAsyncThunk<
  Conversation,
  { channelId: string; participantIds: string[] },
  { state: AuthSliceState & ChatSliceState; rejectValue: string }
>(
  'chat/createConversation',
  async ({ channelId, participantIds }, { getState, rejectWithValue }) => {
    const { currentUser, token } = getState().auth
    if (!currentUser || !token) {
      return rejectWithValue('Sign in to create conversations.')
    }

    try {
      const response = await createConversationApi(
        { channelId, participantIds },
        token,
      )
      return mapConversation(response, currentUser.id)
    } catch (error) {
      return rejectWithValue(errorMessage(error, 'Unable to create conversation.'))
    }
  },
)

export const receiveRemoteConversation = createAsyncThunk<
  Conversation,
  RealtimeConversationPayload,
  { state: AuthSliceState & ChatSliceState; rejectValue: string }
>(
  'chat/receiveRemoteConversation',
  async (payload, { getState, rejectWithValue }) => {
    const { currentUser } = getState().auth
    if (!currentUser) {
      return rejectWithValue('Sign in to receive conversations.')
    }
    if (!payload.participants.includes(currentUser.id)) {
      return rejectWithValue('Conversation does not include the current user.')
    }
    return mapConversation(payload, currentUser.id)
  },
)

export const loadMessages = createAsyncThunk<
  { conversationId: string; messages: Message[] },
  string,
  { state: AuthSliceState & ChatSliceState; rejectValue: string }
>('chat/loadMessages', async (conversationId, { getState, rejectWithValue }) => {
  const token = getState().auth.token
  if (!token) return rejectWithValue('Sign in to load messages.')

  try {
    const conversation = getState().chat.conversations.find(
      (candidate) => candidate.id === conversationId,
    )
    const messages = await listMessages(conversationId, token)
    // The API returns newest first; the chat UI renders oldest to newest.
    return {
      conversationId,
      messages: messages
        .map((message) => mapMessage(message, conversation))
        .sort((a, b) => a.timestamp.localeCompare(b.timestamp)),
    }
  } catch (error) {
    return rejectWithValue(errorMessage(error, 'Unable to load messages.'))
  }
})

export const sendMessage = createAsyncThunk<
  { conversationId: string; message: Message },
  { conversationId: string; text: string },
  { state: AuthSliceState & ChatSliceState; rejectValue: string }
>(
  'chat/sendMessage',
  async ({ conversationId, text }, { getState, rejectWithValue }) => {
    const token = getState().auth.token
    if (!token) return rejectWithValue('Sign in to send messages.')

    try {
      const response = await sendMessageApi(conversationId, { content: text }, token)
      const conversation = getState().chat.conversations.find(
        (candidate) => candidate.id === conversationId,
      )
      return {
        conversationId,
        message: mapMessage(response, conversation),
      }
    } catch (error) {
      return rejectWithValue(errorMessage(error, 'Unable to send message.'))
    }
  },
)

export const markConversationRead = createAsyncThunk<
  { conversationId: string; unread: number },
  { conversationId: string; lastReadAt?: string },
  { state: AuthSliceState & ChatSliceState; rejectValue: string }
>(
  'chat/markConversationRead',
  async ({ conversationId, lastReadAt }, { getState, rejectWithValue }) => {
    const token = getState().auth.token
    if (!token) return rejectWithValue('Sign in to mark messages as read.')

    try {
      const response = await markConversationReadApi(
        conversationId,
        { lastReadAt },
        token,
      )
      return { conversationId: response.conversationId, unread: response.unread }
    } catch (error) {
      return rejectWithValue(
        errorMessage(error, 'Unable to mark messages as read.'),
      )
    }
  },
)

export const receiveRemoteMessage = createAsyncThunk<
  { conversationId: string; message: Message },
  RealtimeMessagePayload,
  { state: AuthSliceState & ChatSliceState; rejectValue: string }
>('chat/receiveRemoteMessage', async (payload, { getState, dispatch, rejectWithValue }) => {
  let conversation = getState().chat.conversations.find(
    (candidate) => candidate.id === payload.conversationId,
  )
  if (!conversation) {
    try {
      await dispatch(loadConversations()).unwrap()
    } catch {
      return rejectWithValue('Conversation is not loaded yet.')
    }
    conversation = getState().chat.conversations.find(
      (candidate) => candidate.id === payload.conversationId,
    )
  }
  if (!conversation) {
    return rejectWithValue('Conversation is not loaded yet.')
  }

  return {
    conversationId: payload.conversationId,
    message: {
      id: payload.messageId,
      conversationId: payload.conversationId,
      senderId: payload.senderId,
      senderName: senderNameFor(conversation, payload.senderId),
      text: payload.content,
      timestamp: payload.createdAt,
    },
  }
})

const chatSlice = createSlice({
  name: 'chat',
  initialState,
  reducers: {
    selectConversation(state, action: PayloadAction<string | null>) {
      state.activeConversationId = action.payload
      state.messages = []
      state.messagesStatus = 'idle'
      state.messagesError = null
      state.messagesLoaded = false

      const conversation = state.conversations.find(
        (item) => item.id === action.payload,
      )
      if (conversation) conversation.unread = 0
    },
    clearChatError(state) {
      state.conversationsError = null
      state.messagesError = null
      state.usersError = null
    },
    resetChat() {
      return initialState
    },
  },
  extraReducers(builder) {
    builder
      .addCase(loadConversations.pending, (state) => {
        state.conversationsStatus = 'loading'
        state.conversationsError = null
      })
      .addCase(loadConversations.fulfilled, (state, action) => {
        state.conversationsStatus = 'idle'
        state.conversations = mergeConversations(
          state.conversations,
          action.payload,
          state.activeConversationId,
        )
      })
      .addCase(loadConversations.rejected, (state, action) => {
        state.conversationsStatus = 'idle'
        state.conversationsError =
          action.payload ?? action.error.message ?? 'Unable to load conversations.'
      })
      .addCase(loadUsers.pending, (state) => {
        state.usersStatus = 'loading'
        state.usersError = null
      })
      .addCase(loadUsers.fulfilled, (state, action) => {
        state.usersStatus = 'idle'
        state.users = action.payload
      })
      .addCase(loadUsers.rejected, (state, action) => {
        state.usersStatus = 'idle'
        state.usersError =
          action.payload ?? action.error.message ?? 'Unable to load users.'
      })
      .addCase(createConversation.fulfilled, (state, action) => {
        const existing = state.conversations.findIndex(
          (conversation) => conversation.id === action.payload.id,
        )
        if (existing >= 0) {
          state.conversations[existing] = action.payload
        } else {
          state.conversations.push(action.payload)
        }
        sortByRecent(state.conversations)
        state.activeConversationId = action.payload.id
        state.messages = []
        state.messagesLoaded = false
        state.messagesStatus = 'idle'
      })
      .addCase(createConversation.rejected, (state, action) => {
        state.conversationsError =
          action.payload ?? action.error.message ?? 'Unable to create conversation.'
      })
      .addCase(receiveRemoteConversation.fulfilled, (state, action) => {
        const incoming = action.payload
        const existing = state.conversations.find(
          (conversation) => conversation.id === incoming.id,
        )

        if (existing) {
          // The creator already added this conversation locally. Keep any newer
          // local last-message state while filling in the server metadata.
          existing.channelId = incoming.channelId
          existing.title = incoming.title
          existing.participants = incoming.participants
          existing.participantNames = incoming.participantNames
          existing.lastMessage = existing.lastMessage || incoming.lastMessage
          existing.updatedAt =
            existing.updatedAt > incoming.updatedAt
              ? existing.updatedAt
              : incoming.updatedAt
          existing.unread =
            existing.id === state.activeConversationId ? 0 : existing.unread
        } else {
          state.conversations.push(incoming)
        }

        sortByRecent(state.conversations)
      })
      .addCase(loadMessages.pending, (state, action) => {
        state.messagesStatus = 'loading'
        state.messagesError = null
        state.messagesLoaded = false
        if (state.activeConversationId !== action.meta.arg) {
          state.messages = []
        }
      })
      .addCase(loadMessages.fulfilled, (state, action) => {
        if (state.activeConversationId !== action.payload.conversationId) return
        state.messagesStatus = 'idle'
        state.messagesLoaded = true
        state.messages = action.payload.messages
      })
      .addCase(loadMessages.rejected, (state, action) => {
        state.messagesStatus = 'idle'
        state.messagesError =
          action.payload ?? action.error.message ?? 'Unable to load messages.'
      })
      .addCase(sendMessage.pending, (state) => {
        state.messagesError = null
      })
      .addCase(sendMessage.fulfilled, (state, action) => {
        const conversation = state.conversations.find(
          (item) => item.id === action.payload.conversationId,
        )
        if (state.activeConversationId === action.payload.conversationId) {
          upsertMessage(state.messages, action.payload.message)
        }
        if (conversation) {
          conversation.lastMessage = action.payload.message.text
          conversation.lastMessageId = action.payload.message.id
          conversation.updatedAt = action.payload.message.timestamp
        }
      })
      .addCase(sendMessage.rejected, (state, action) => {
        state.messagesError =
          action.payload ?? action.error.message ?? 'Unable to send message.'
      })
      .addCase(markConversationRead.fulfilled, (state, action) => {
        const conversation = state.conversations.find(
          (item) => item.id === action.payload.conversationId,
        )
        if (!conversation) return

        // A message arrived while this request was in flight. Its realtime
        // handler already adjusted local unread, so do not overwrite that with
        // a result computed before the message existed.
        const readAt = action.meta.arg.lastReadAt
        if (readAt && conversation.updatedAt > readAt) return

        conversation.unread = action.payload.unread
      })
      .addCase(markConversationRead.rejected, (state, action) => {
        state.messagesError =
          action.payload ??
          action.error.message ??
          'Unable to mark messages as read.'
      })
      .addCase(receiveRemoteMessage.fulfilled, (state, action) => {
        const conversation = state.conversations.find(
          (item) => item.id === action.payload.conversationId,
        )
        const isActive = state.activeConversationId === action.payload.conversationId

        // state.messages belongs to the active conversation only. Messages for
        // other conversations must not be rendered in the open chat.
        if (isActive && state.messagesLoaded) {
          upsertMessage(state.messages, action.payload.message)
        }

        if (conversation) {
          conversation.lastMessage = action.payload.message.text
          conversation.updatedAt = action.payload.message.timestamp
          if (!isActive && conversation.lastMessageId !== action.payload.message.id) {
            conversation.unread += 1
          }
          conversation.lastMessageId = action.payload.message.id
        }
      })
  },
})

export const { selectConversation, clearChatError, resetChat } = chatSlice.actions
export const chatReducer = chatSlice.reducer

export function selectConversations(state: { chat: ChatState }) {
  return state.chat.conversations
}

export function selectActiveConversationId(state: { chat: ChatState }) {
  return state.chat.activeConversationId
}

export function selectMessages(state: { chat: ChatState }) {
  return state.chat.messages
}

export function selectMessagesLoaded(state: { chat: ChatState }) {
  return state.chat.messagesLoaded
}

export function selectActiveConversation(state: { chat: ChatState }) {
  return state.chat.conversations.find(
    (conversation) => conversation.id === state.chat.activeConversationId,
  )
}

export function selectConversationsStatus(state: { chat: ChatState }) {
  return state.chat.conversationsStatus
}

export function selectUsers(state: { chat: ChatState }) {
  return state.chat.users
}

export function selectUsersStatus(state: { chat: ChatState }) {
  return state.chat.usersStatus
}

export function selectUsersError(state: { chat: ChatState }) {
  return state.chat.usersError
}

export function selectMessagesStatus(state: { chat: ChatState }) {
  return state.chat.messagesStatus
}

export function selectChatError(state: { chat: ChatState }) {
  return (
    state.chat.conversationsError ??
    state.chat.messagesError ??
    state.chat.usersError
  )
}
