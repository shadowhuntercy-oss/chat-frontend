import { createAsyncThunk, createSlice } from '@reduxjs/toolkit'
import type { PayloadAction } from '@reduxjs/toolkit'
import {
  createConversation as createConversationApi,
  listUsers,
  markConversationRead as markConversationReadApi,
  sendMessage as sendMessageApi,
} from '../../api/endpoints'
import { ApiError } from '../../api/http'
import { mapConversation, mapMessage } from '../../chat/mappers'
import { encryptMessage } from '../../crypto/e2ee'
import { canWriteLocalText } from '../../crypto/localEncryption'
import {
  prepareImage,
} from '../../attachments/attachmentCrypto'
import { putAttachmentBlob, moveAttachmentBlob } from '../../attachments/blobCache'
import { uploadAttachmentBytes } from '../../attachments/upload'
import { db } from '../../db/db'
import type { ChatState } from '../chatTypes'
import type { LinkPreview } from '../../api/types'
import type { Conversation, Message, PublicUser } from '../types'
import {
  clearReadWatermark,
  saveMarkRead,
  saveReadWatermark,
  saveSentMessage,
  upsertConversation,
} from '../../sync/localDb'
import { createLocalMessageId, queueOutgoingMessage } from '../../sync/outbox'

interface AuthSliceState {
  auth: {
    currentUser: { id: string; name: string } | null
    token: string | null
  }
}

interface ChatSliceState {
  chat: ChatState
}

const initialState: ChatState = {
  users: [],
  activeConversationId: null,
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

function userIdFromPk(pk: string): string {
  return pk.replace(/^USER#/, '')
}

/**
 * The browser can report `onLine` while the API is still unreachable (Wi-Fi
 * portal, sleeping server, proxy restart). Treat those as offline so the
 * message is persisted to Dexie instead of being rejected.
 */
function isTransientSendError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return (
      error.status >= 500 ||
      error.status === 408 ||
      error.status === 425 ||
      error.status === 429
    )
  }
  return error instanceof TypeError
}

export const loadUsers = createAsyncThunk<
  PublicUser[],
  void,
  { state: AuthSliceState & ChatSliceState; rejectValue: string }
>('chat/loadUsers', async (_, { getState, rejectWithValue }) => {
  const token = getState().auth.token
  try {
    const users = await listUsers(token)
    return users.map((user) => ({
      id: userIdFromPk(user.PK),
      name: user.username,
      email: user.email,
    }))
  } catch (error) {
    return rejectWithValue(errorMessage(error, 'Unable to load users.'))
  }
})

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
      const conversation = mapConversation(response, currentUser.id)
      await upsertConversation(conversation)
      return conversation
    } catch (error) {
      return rejectWithValue(errorMessage(error, 'Unable to create conversation.'))
    }
  },
)

export const sendMessage = createAsyncThunk<
  { conversationId: string; message: Message },
  { conversationId: string; text: string; linkPreview?: LinkPreview },
  { state: AuthSliceState & ChatSliceState; rejectValue: string }
>(
  'chat/sendMessage',
  async ({ conversationId, text, linkPreview }, { getState, rejectWithValue }) => {
    const { currentUser, token } = getState().auth
    if (!currentUser || !token) {
      return rejectWithValue('Sign in to send messages.')
    }
    if (!(await canWriteLocalText())) {
      return rejectWithValue('Unlock local messages before sending.')
    }

    try {
      const conversation = await getConversation(conversationId)
      if (!conversation) {
        return rejectWithValue(
          'This conversation is not available yet. Sync and try again.',
        )
      }

      const offline =
        typeof navigator !== 'undefined' && navigator.onLine === false
      const queuedMessage: Message = {
        id: createLocalMessageId(),
        conversationId,
        senderId: currentUser.id,
        senderName: currentUser.name,
        text,
        timestamp: new Date().toISOString(),
        status: 'pending',
        encrypted: true,
        ...(linkPreview ? { linkPreview } : {}),
      }

      if (offline) {
        await queueOutgoingMessage(queuedMessage)
        return { conversationId, message: queuedMessage }
      }

      try {
        // Encrypt for every participant device before handing the envelope to
        // the server. The server stores and relays ciphertext it cannot read.
        const participantIds = Array.from(
          new Set([...conversation.participants, currentUser.id]),
        )
        const content = await encryptMessage({
          plaintext: text,
          conversationId,
          senderId: currentUser.id,
          participantIds,
          token,
        })
        const response = await sendMessageApi(
          conversationId,
          { content, encrypted: true, ...(linkPreview ? { linkPreview } : {}) },
          token,
        )
        // The API echoes the envelope; keep the plaintext the user typed locally.
        const message: Message = {
          ...mapMessage(response, conversation),
          text,
          ...(linkPreview && !response.linkPreview ? { linkPreview } : {}),
        }
        await saveSentMessage(message, getState().chat.activeConversationId)
        return { conversationId, message }
      } catch (error) {
        if (!isTransientSendError(error)) throw error

        // Connectivity dropped between the `offline` check and the request.
        // Keep the message in Dexie so the next sync flushes it in order.
        console.warn('[chat] send failed; queuing message for retry', error)
        await queueOutgoingMessage(queuedMessage)
        return { conversationId, message: queuedMessage }
      }
    } catch (error) {
      return rejectWithValue(errorMessage(error, 'Unable to send message.'))
    }
  },
)

export const sendImage = createAsyncThunk<
  { conversationId: string; message: Message },
  { conversationId: string; file: File; caption?: string },
  { state: AuthSliceState & ChatSliceState; rejectValue: string }
>(
  'chat/sendImage',
  async ({ conversationId, file, caption }, { getState, rejectWithValue }) => {
    const { currentUser, token } = getState().auth
    if (!currentUser || !token) {
      return rejectWithValue('Sign in to send images.')
    }
    if (!(await canWriteLocalText())) {
      return rejectWithValue('Unlock local messages before sending.')
    }

    try {
      const conversation = await getConversation(conversationId)
      if (!conversation) {
        return rejectWithValue(
          'This conversation is not available yet. Sync and try again.',
        )
      }

      const prepared = await prepareImage(file)
      const text = caption?.trim() ?? ''
      const localAttachmentId = createLocalMessageId()
      const attachmentBase = {
        key: '',
        mimeType: prepared.mimeType,
        size: prepared.bytes.byteLength,
        width: prepared.width,
        height: prepared.height,
        encrypted: false,
      }

      // Keep the plaintext bytes locally so the image renders immediately
      // and works offline, even while the message is still queued.
      await putAttachmentBlob(localAttachmentId, prepared.bytes, prepared.mimeType)

      const offline =
        typeof navigator !== 'undefined' && navigator.onLine === false

      if (!offline) {
        try {
          const key = await uploadAttachmentBytes({
            conversationId,
            token,
            bytes: prepared.bytes,
            mimeType: prepared.mimeType,
          })
          const attachment = { ...attachmentBase, key }
          // Caption text goes through the normal E2EE flow; the attachment
          // bytes themselves are plaintext on S3 (access-controlled by the API).
          const content = await encryptMessage({
            plaintext: text,
            conversationId,
            senderId: currentUser.id,
            participantIds: Array.from(
              new Set([...conversation.participants, currentUser.id]),
            ),
            token,
          })
          const response = await sendMessageApi(
            conversationId,
            { content, encrypted: true, attachment },
            token,
          )
          const finalAttachment = response.attachment ?? attachment
          const message: Message = {
            ...mapMessage(response, conversation),
            text,
            attachment: finalAttachment,
          }
          await moveAttachmentBlob(localAttachmentId, finalAttachment.key)
          await saveSentMessage(
            message,
            getState().chat.activeConversationId,
          )
          return { conversationId, message }
        } catch (error) {
          // A rejected upload (bad MIME, too large, not a participant) is not
          // retryable. Anything else may be a network blip, so fall through and
          // queue the image for the outbox.
          if (
            error instanceof ApiError &&
            error.status >= 400 &&
            error.status < 500
          ) {
            throw error
          }
          console.warn('[chat] image upload failed; queueing for retry', error)
        }
      }

      // Offline: queue the image for later upload using the outbox.
      // Store the attachment bytes in IndexedDB under the local ID so that
      // flushOutbox can retrieve and upload them when the device comes back online.
      await putAttachmentBlob(localAttachmentId, prepared.bytes, prepared.mimeType)

      const message: Message = {
        id: createLocalMessageId(),
        conversationId,
        senderId: currentUser.id,
        senderName: currentUser.name,
        text,
        timestamp: new Date().toISOString(),
        status: 'pending',
        encrypted: true,
        attachment: {
          ...attachmentBase,
          key: '',
          localId: localAttachmentId,
        },
      }
      await queueOutgoingMessage(message)
      return { conversationId, message }
    } catch (error) {
      return rejectWithValue(errorMessage(error, 'Unable to send image.'))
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

    const offline =
      typeof navigator !== 'undefined' && navigator.onLine === false
    if (offline) {
      await saveMarkRead(conversationId, 0, lastReadAt)
      if (lastReadAt) {
        await saveReadWatermark(conversationId, lastReadAt)
      }
      return { conversationId, unread: 0 }
    }

    try {
      const response = await markConversationReadApi(
        conversationId,
        { lastReadAt },
        token,
      )
      await saveMarkRead(conversationId, response.unread, lastReadAt)
      if (lastReadAt) {
        await clearReadWatermark(conversationId)
      }
      return { conversationId: response.conversationId, unread: response.unread }
    } catch (error) {
      return rejectWithValue(
        errorMessage(error, 'Unable to mark messages as read.'),
      )
    }
  },
)

/** Read-through helper so API responses map sender names from the local database. */
async function getConversation(
  conversationId: string,
): Promise<Conversation | undefined> {
  return db.conversations.get(conversationId)
}

const chatSlice = createSlice({
  name: 'chat',
  initialState,
  reducers: {
    selectConversation(state, action: PayloadAction<string | null>) {
      state.activeConversationId = action.payload
      state.messagesError = null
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
        state.activeConversationId = action.payload.id
      })
      .addCase(createConversation.rejected, (state, action) => {
        state.conversationsError =
          action.payload ?? action.error.message ?? 'Unable to create conversation.'
      })
      .addCase(sendMessage.pending, (state) => {
        state.messagesError = null
      })
      .addCase(sendMessage.rejected, (state, action) => {
        state.messagesError =
          action.payload ?? action.error.message ?? 'Unable to send message.'
      })
      .addCase(sendImage.pending, (state) => {
        state.messagesError = null
      })
      .addCase(sendImage.rejected, (state, action) => {
        state.messagesError =
          action.payload ?? action.error.message ?? 'Unable to send image.'
      })
      .addCase(markConversationRead.rejected, (state, action) => {
        state.messagesError =
          action.payload ??
          action.error.message ??
          'Unable to mark messages as read.'
      })
  },
})

export const { selectConversation, clearChatError, resetChat } = chatSlice.actions
export const chatReducer = chatSlice.reducer

export function selectActiveConversationId(state: { chat: ChatState }) {
  return state.chat.activeConversationId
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

export function selectChatError(state: { chat: ChatState }) {
  return (
    state.chat.conversationsError ??
    state.chat.messagesError ??
    state.chat.usersError
  )
}
