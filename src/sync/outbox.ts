import { sendMessage as sendMessageApi } from '../api/endpoints'
import { ApiError } from '../api/http'
import { mapMessage } from '../chat/mappers'
import { encryptMessage, EncryptionError } from '../crypto/e2ee'
import { db } from '../db/db'
import type { Message } from '../store/types'
import type { ChatSession } from './session'

/** Client-side id for a message that has not reached the server yet. */
export function createLocalMessageId(): string {
  return `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * Persist a message composed while offline. It is marked `pending` so the next
 * sync can flush it, and the conversation preview updates immediately.
 */
export async function queueOutgoingMessage(message: Message): Promise<void> {
  await db.transaction('rw', db.messages, db.conversations, async () => {
    await db.messages.put({ ...message, status: 'pending' })
    const conversation = await db.conversations.get(message.conversationId)
    if (!conversation) return
    await db.conversations.put({
      ...conversation,
      lastMessage: message.text,
      updatedAt:
        conversation.updatedAt <= message.timestamp
          ? message.timestamp
          : conversation.updatedAt,
      unread: 0,
    })
  })
}

/**
 * Send every queued message in the order it was written. Network/5xx failures
 * leave the message pending and stop the flush so a later sync can retry;
 * permanent 4xx failures are flagged as failed instead of retried forever.
 */
export async function flushOutbox(session: ChatSession): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return

  const queued = await db.messages
    .where('status')
    .anyOf('pending', 'failed')
    .sortBy('timestamp')

  for (const message of queued) {
    const shouldContinue = await flushMessage(session, message)
    if (!shouldContinue) break
  }
}

async function flushMessage(
  session: ChatSession,
  message: Message,
): Promise<boolean> {
  try {
    const conversation = await db.conversations.get(message.conversationId)
    if (!conversation) {
      await db.messages.update(message.id, { status: 'failed' })
      return true
    }

    // Encrypt at flush time: the keys and token may only be available after the
    // device comes back online, even though the text was composed offline.
    const content = await encryptMessage({
      plaintext: message.text,
      conversationId: message.conversationId,
      senderId: session.userId,
      participantIds: Array.from(
        new Set([...conversation.participants, session.userId]),
      ),
      token: session.token,
    })
    const response = await sendMessageApi(
      message.conversationId,
      { content, encrypted: true },
      session.token,
    )
    const delivered: Message = {
      ...mapMessage(response, conversation),
      text: message.text,
    }

    await db.transaction('rw', db.messages, db.conversations, async () => {
      await db.messages.delete(message.id)
      await db.messages.put(delivered)

      const current = await db.conversations.get(message.conversationId)
      if (!current) return

      const isNewest = current.updatedAt <= message.timestamp
      await db.conversations.put({
        ...current,
        lastMessage: isNewest ? delivered.text : current.lastMessage,
        lastMessageId: isNewest ? delivered.id : current.lastMessageId,
        updatedAt: isNewest ? delivered.timestamp : current.updatedAt,
        unread: 0,
      })
    })
    return true
  } catch (error) {
    if (error instanceof EncryptionError) {
      // Recipients may not have registered a device key yet. Keep the message
      // queued and retry on a later sync instead of failing it permanently.
      console.warn('[outbox] cannot encrypt queued message yet', error)
      return true
    }
    if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
      await db.messages.update(message.id, { status: 'failed' })
      return true
    }
    return false
  }
}
