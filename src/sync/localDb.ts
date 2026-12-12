import type { ConversationResponse, RealtimeMessagePayload } from '../api/types'
import { mapConversation, senderNameFor } from '../chat/mappers'
import { resolveMessageContent } from '../crypto/e2ee'
import { db } from '../db/db'
import type { Conversation, Message } from '../store/types'

export async function upsertConversation(
  conversation: Conversation,
): Promise<void> {
  await db.conversations.put(conversation)
}

export async function saveMessagePage(messages: Message[]): Promise<void> {
  if (messages.length === 0) return
  await db.messages.bulkPut(messages)
}

export async function saveSentMessage(
  message: Message,
  activeConversationId: string | null,
): Promise<void> {
  await db.transaction('rw', db.messages, db.conversations, async () => {
    await db.messages.put(message)
    const conversation = await db.conversations.get(message.conversationId)
    if (!conversation) return

    const isNewest = conversation.updatedAt <= message.timestamp
    await db.conversations.put({
      ...conversation,
      lastMessage: isNewest ? message.text : conversation.lastMessage,
      lastMessageId: isNewest ? message.id : conversation.lastMessageId,
      updatedAt: isNewest ? message.timestamp : conversation.updatedAt,
      unread:
        conversation.id === activeConversationId ? 0 : conversation.unread,
    })
  })
}

export async function saveIncomingMessage(
  payload: RealtimeMessagePayload,
  currentUserId: string,
  activeConversationId: string | null,
  token?: string | null,
): Promise<void> {
  // Realtime and web push can deliver the same message (and a push can arrive
  // after a sync already stored it). Never decrypt or rewrite an existing row:
  // the first writer already stored the canonical copy.
  if (await db.messages.get(payload.messageId)) return

  const resolved = await resolveMessageContent({
    content: payload.content,
    conversationId: payload.conversationId,
    senderId: payload.senderId,
    currentUserId,
    token,
  })

  await db.transaction('rw', db.messages, db.conversations, async () => {
    const conversation = await db.conversations.get(payload.conversationId)
    const alreadyStored = await db.messages.get(payload.messageId)
    const message: Message = {
      id: payload.messageId,
      conversationId: payload.conversationId,
      senderId: payload.senderId,
      senderName:
        payload.senderName ?? senderNameFor(conversation, payload.senderId),
      text: resolved.text,
      timestamp: payload.createdAt,
      ...(resolved.encrypted ? { encrypted: true } : {}),
    }
    await db.messages.put(message)

    if (!conversation) return
    const isActive = conversation.id === activeConversationId
    const isMine = payload.senderId === currentUserId
    // The same message can arrive through realtime and a push notification
    // (or a sync that overlapped the push). Only count the first delivery.
    const shouldCount = !alreadyStored && !isActive && !isMine
    const isNewest = conversation.updatedAt <= message.timestamp

    await db.conversations.put({
      ...conversation,
      lastMessage: isNewest ? message.text : conversation.lastMessage,
      lastMessageId: isNewest ? message.id : conversation.lastMessageId,
      updatedAt: isNewest ? message.timestamp : conversation.updatedAt,
      unread: shouldCount ? conversation.unread + 1 : conversation.unread,
    })
  })
}

export async function saveRemoteConversation(
  payload: ConversationResponse,
  currentUserId: string,
  activeConversationId: string | null = null,
): Promise<void> {
  const incoming = mapConversation(payload, currentUserId)
  await db.transaction('rw', db.conversations, async () => {
    const existing = await db.conversations.get(incoming.id)
    if (!existing) {
      await db.conversations.put({
        ...incoming,
        unread: incoming.id === activeConversationId ? 0 : incoming.unread,
      })
      return
    }

    const incomingIsNewer = incoming.updatedAt >= existing.updatedAt
    await db.conversations.put({
      ...incoming,
      lastMessage: incomingIsNewer
        ? incoming.lastMessage
        : existing.lastMessage,
      lastMessageId: incomingIsNewer
        ? incoming.lastMessageId
        : existing.lastMessageId,
      updatedAt: incomingIsNewer ? incoming.updatedAt : existing.updatedAt,
      unread:
        incoming.id === activeConversationId
          ? 0
          : incomingIsNewer
            ? incoming.unread
            : existing.unread,
    })
  })
}

export async function saveMarkRead(
  conversationId: string,
  unread: number,
  readAt?: string,
): Promise<void> {
  await db.transaction('rw', db.conversations, async () => {
    const conversation = await db.conversations.get(conversationId)
    if (!conversation) return
    // A message may have arrived while the request was in flight; its realtime
    // handler already incremented the local count, so don't clobber it.
    if (readAt && conversation.updatedAt > readAt) return
    await db.conversations.update(conversationId, { unread })
  })
}

const READ_WATERMARK_PREFIX = 'readAt:'

/** Remember how far the user has read while the server is unreachable. */
export async function saveReadWatermark(
  conversationId: string,
  readAt: string,
): Promise<void> {
  await db.meta.put({
    key: `${READ_WATERMARK_PREFIX}${conversationId}`,
    value: readAt,
  })
}

export async function clearReadWatermark(
  conversationId: string,
): Promise<void> {
  await db.meta.delete(`${READ_WATERMARK_PREFIX}${conversationId}`)
}

/** Read watermarks that still need to be sent to the server. */
export async function listReadWatermarks(): Promise<
  Array<{ conversationId: string; readAt: string }>
> {
  const entries = await db.meta
    .where('key')
    .startsWith(READ_WATERMARK_PREFIX)
    .toArray()
  return entries
    .filter((entry) => typeof entry.value === 'string')
    .map((entry) => ({
      conversationId: entry.key.slice(READ_WATERMARK_PREFIX.length),
      readAt: entry.value as string,
    }))
}

/**
 * Map of conversation id to the newest timestamp the user read locally. Used
 * while merging the server's unread counters so an offline read is not undone.
 */
export async function loadReadWatermarks(): Promise<Map<string, string>> {
  const markers = await listReadWatermarks()
  return new Map(markers.map((marker) => [marker.conversationId, marker.readAt]))
}

export async function clearLocalDb(): Promise<void> {
  await db.transaction(
    'rw',
    db.conversations,
    db.messages,
    db.meta,
    async () => {
      await Promise.all([db.conversations.clear(), db.messages.clear()])
      // Keep the device's E2EE identity across sign-out: losing the private key
      // would make every message encrypted to this device unreadable forever.
      const metaKeys = await db.meta.toCollection().primaryKeys()
      const removable = metaKeys.filter((key) => !key.startsWith('e2ee:'))
      if (removable.length > 0) {
        await db.meta.bulkDelete(removable)
      }
    },
  )
}
