import type { ConversationResponse, RealtimeMessagePayload } from '../api/types'
import { mapConversation, senderNameFor } from '../chat/mappers'
import { resolveMessageContent } from '../crypto/e2ee'
import {
  clearLocalEncryptionKeys,
  decryptStoredText,
  isLocalEncryptionConfigured,
  sealStoredText,
} from '../crypto/localEncryption'
import { db } from '../db/db'
import type { Conversation, Message } from '../store/types'

/** Seal the preview and keep `encrypted` in sync with what was written. */
async function sealConversation(
  conversation: Conversation,
  preview: string,
  configured: boolean,
): Promise<Conversation> {
  const sealed = await sealStoredText(preview, configured)
  return { ...conversation, lastMessage: sealed.text, encrypted: sealed.encrypted }
}

/**
 * Seal the message text and, for image messages, the attachment key. Both are
 * sensitive: without the key the cached S3 bytes are useless.
 */
async function sealMessage(
  message: Message,
  configured: boolean,
): Promise<Message> {
  const sealedText = await sealStoredText(message.text, configured)
  const sealedKey = message.attachmentKey
    ? await sealStoredText(message.attachmentKey, configured)
    : null
  return {
    ...message,
    ...sealedText,
    ...(sealedKey ? { attachmentKey: sealedKey.text } : {}),
  }
}

export async function upsertConversation(
  conversation: Conversation,
): Promise<void> {
  const configured = await isLocalEncryptionConfigured()
  await db.conversations.put(
    await sealConversation(conversation, conversation.lastMessage, configured),
  )
}

export async function saveMessagePage(messages: Message[]): Promise<void> {
  if (messages.length === 0) return
  const configured = await isLocalEncryptionConfigured()
  const stored = await Promise.all(
    messages.map((message) => sealMessage(message, configured)),
  )
  await db.messages.bulkPut(stored)
}

export async function saveSentMessage(
  message: Message,
  activeConversationId: string | null,
): Promise<void> {
  const configured = await isLocalEncryptionConfigured()
  const sealedMessage = await sealMessage(message, configured)
  const sealedPreview = await sealStoredText(message.text || '📷 Photo', configured)

  await db.transaction('rw', db.messages, db.conversations, async () => {
    await db.messages.put(sealedMessage)
    const conversation = await db.conversations.get(message.conversationId)
    if (!conversation) return

    const isNewest = conversation.updatedAt <= message.timestamp
    if (!isNewest) {
      await db.conversations.put({
        ...conversation,
        unread:
          conversation.id === activeConversationId ? 0 : conversation.unread,
      })
      return
    }

    await db.conversations.put({
      ...conversation,
      lastMessage: sealedPreview.text,
      encrypted: sealedPreview.encrypted,
      lastMessageId: message.id,
      updatedAt: message.timestamp,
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
  // the first writer already stored the canonical copy. However, a push can
  // arrive before the realtime event that carries link metadata, so backfill
  // just that field when the later delivery has it.
  const existing = await db.messages.get(payload.messageId)
  if (existing) {
    if (payload.linkPreview) {
      // A push may carry only the URL while realtime/sync carries the full
      // metadata. Keep whichever fields are already present and fill the rest.
      const merged = existing.linkPreview
        ? { ...payload.linkPreview, ...existing.linkPreview }
        : payload.linkPreview
      if (JSON.stringify(existing.linkPreview) !== JSON.stringify(merged)) {
        await db.messages.update(payload.messageId, { linkPreview: merged })
      }
    }
    return
  }

  const resolved = await resolveMessageContent({
    content: payload.content,
    conversationId: payload.conversationId,
    senderId: payload.senderId,
    currentUserId,
    token,
    attachment: payload.attachment,
  })
  const configured = await isLocalEncryptionConfigured()
  const sealedText = await sealStoredText(resolved.text, configured)
  const sealedPreview = await sealStoredText(
    resolved.text || (payload.attachment ? '📷 Photo' : ''),
    configured,
  )
  const sealedKey = resolved.attachmentKey
    ? await sealStoredText(resolved.attachmentKey, configured)
    : null

  await db.transaction('rw', db.messages, db.conversations, async () => {
    const conversation = await db.conversations.get(payload.conversationId)
    const alreadyStored = await db.messages.get(payload.messageId)
    const message: Message = {
      id: payload.messageId,
      conversationId: payload.conversationId,
      senderId: payload.senderId,
      senderName:
        payload.senderName ?? senderNameFor(conversation, payload.senderId),
      timestamp: payload.createdAt,
      ...(resolved.encrypted ? { encrypted: true } : {}),
      ...(payload.attachment ? { attachment: payload.attachment } : {}),
      ...(payload.linkPreview ? { linkPreview: payload.linkPreview } : {}),
      ...(sealedKey ? { attachmentKey: sealedKey.text } : {}),
      ...sealedText,
    }
    await db.messages.put(message)

    if (!conversation) return
    const isActive = conversation.id === activeConversationId
    const isMine = payload.senderId === currentUserId
    // The same message can arrive through realtime and a push notification
    // (or a sync that overlapped the push). Only count the first delivery.
    const shouldCount = !alreadyStored && !isActive && !isMine
    const isNewest = conversation.updatedAt <= message.timestamp

    if (isNewest) {
      await db.conversations.put({
        ...conversation,
        lastMessage: sealedPreview.text,
        encrypted: sealedPreview.encrypted,
        lastMessageId: message.id,
        updatedAt: message.timestamp,
        unread: shouldCount ? conversation.unread + 1 : conversation.unread,
      })
      return
    }

    await db.conversations.put({
      ...conversation,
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
  const configured = await isLocalEncryptionConfigured()
  const existing = await db.conversations.get(incoming.id)

  if (!existing) {
    const sealedPreview = await sealStoredText(incoming.lastMessage, configured)
    await db.conversations.put({
      ...incoming,
      lastMessage: sealedPreview.text,
      encrypted: sealedPreview.encrypted,
      unread: incoming.id === activeConversationId ? 0 : incoming.unread,
    })
    return
  }

  const incomingIsNewer = incoming.updatedAt >= existing.updatedAt
  const existingPreview = await decryptStoredText(
    existing.lastMessage,
    existing.encrypted,
  )
  const preview = incomingIsNewer ? incoming.lastMessage : existingPreview
  const sealedPreview = await sealStoredText(preview, configured)
  await db.conversations.put({
    ...incoming,
    lastMessage: sealedPreview.text,
    encrypted: sealedPreview.encrypted,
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

/** Decrypt rows for display. Legacy plaintext rows are returned untouched. */
export async function decodeMessages(messages: Message[]): Promise<Message[]> {
  return Promise.all(
    messages.map(async (message) => ({
      ...message,
      text: await decryptStoredText(message.text, message.encrypted),
      ...(message.attachmentKey
        ? {
            attachmentKey: await decryptStoredText(
              message.attachmentKey,
              message.encrypted,
            ),
          }
        : {}),
    })),
  )
}

/** Decrypt conversation previews for display. */
export async function decodeConversations(
  conversations: Conversation[],
): Promise<Conversation[]> {
  return Promise.all(
    conversations.map(async (conversation) => ({
      ...conversation,
      lastMessage: await decryptStoredText(
        conversation.lastMessage,
        conversation.encrypted,
      ),
    })),
  )
}

export async function clearLocalDb(): Promise<void> {
  // Drop all in-memory wrapping keys before deleting the wrapped config.
  await clearLocalEncryptionKeys()
  await db.transaction(
    'rw',
    db.conversations,
    db.messages,
    db.blobs,
    db.meta,
    async () => {
      await Promise.all([
        db.conversations.clear(),
        db.messages.clear(),
        db.blobs.clear(),
      ])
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
