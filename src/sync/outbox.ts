import { sendMessage as sendMessageApi } from '../api/endpoints'
import { ApiError } from '../api/http'
import { mapMessage } from '../chat/mappers'
import { encryptMessage, EncryptionError } from '../crypto/e2ee'
import {
  decryptStoredTextForWrite,
  isLocalEncryptionConfigured,
  sealStoredText,
} from '../crypto/localEncryption'
import {
  getAttachmentBlob,
  moveAttachmentBlob,
} from '../attachments/blobCache'
import { uploadAttachmentBytes } from '../attachments/upload'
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
  const configured = await isLocalEncryptionConfigured()
  const sealedMessage = {
    ...message,
    ...(await sealStoredText(message.text, configured)),
  }
  const sealedPreview = await sealStoredText(
    message.text || (message.attachment ? '📷 Photo' : ''),
    configured,
  )

  await db.transaction('rw', db.messages, db.conversations, async () => {
    await db.messages.put({ ...sealedMessage, status: 'pending' })
    const conversation = await db.conversations.get(message.conversationId)
    if (!conversation) return
    await db.conversations.put({
      ...conversation,
      lastMessage: sealedPreview.text,
      encrypted: sealedPreview.encrypted,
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
    // The database is shared by every account used in this browser profile.
    // Only flush messages composed by the signed-in user.
    if (message.senderId !== session.userId) continue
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

    // The queued text may be encrypted at rest. Decrypt before wrapping it in
    // an E2EE envelope, then seal it again for local storage.
    const plaintext = await decryptStoredTextForWrite(
      message.text,
      message.encrypted,
    )

    let attachment = message.attachment
    if (attachment && !attachment.key) {
      // Image bytes are cached locally under a local id until they reach S3.
      // Upload them as plaintext now that we're online.
      const blob = attachment.localId
        ? await getAttachmentBlob(attachment.localId)
        : undefined
      if (!blob) {
        await db.messages.update(message.id, { status: 'failed' })
        return true
      }

      const key = await uploadAttachmentBytes({
        conversationId: message.conversationId,
        token: session.token,
        bytes: blob.bytes,
        mimeType: attachment.mimeType,
      })
      attachment = { ...attachment, key }
      // Persist the key before sending so a failed send does not re-upload.
      await db.messages.update(message.id, { attachment })
      if (attachment.localId) {
        await moveAttachmentBlob(attachment.localId, key)
      }
    }

    // Encrypt at flush time: the keys and token may only be available after the
    // device comes back online, even though the text was composed offline.
    const content = await encryptMessage({
      plaintext,
      conversationId: message.conversationId,
      senderId: session.userId,
      participantIds: Array.from(
        new Set([...conversation.participants, session.userId]),
      ),
      token: session.token,
    })
    const response = await sendMessageApi(
      message.conversationId,
      {
        content,
        encrypted: true,
        ...(attachment ? { attachment } : {}),
      },
      session.token,
    )
    const configured = await isLocalEncryptionConfigured()
    const sealedText = await sealStoredText(plaintext, configured)
    const sealedPreview = await sealStoredText(
      plaintext || (attachment ? '📷 Photo' : ''),
      configured,
    )
    const delivered: Message = {
      ...mapMessage(response, conversation),
      text: sealedText.text,
      ...(sealedText.encrypted !== undefined
        ? { encrypted: sealedText.encrypted }
        : {}),
      ...(attachment
        ? { attachment: response.attachment ?? attachment }
        : {}),
    }

    await db.transaction('rw', db.messages, db.conversations, async () => {
      await db.messages.delete(message.id)
      await db.messages.put(delivered)

      const current = await db.conversations.get(message.conversationId)
      if (!current) return

      const isNewest = current.updatedAt <= message.timestamp
      if (!isNewest) {
        await db.conversations.put({ ...current, unread: 0 })
        return
      }

      await db.conversations.put({
        ...current,
        lastMessage: sealedPreview.text,
        encrypted: sealedPreview.encrypted,
        lastMessageId: delivered.id,
        updatedAt: delivered.timestamp,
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
      // Permanent client error: mark failed and keep flushing the rest.
      await db.messages.update(message.id, { status: 'failed' })
      return true
    }
    // Transient failure (network, 5xx, S3 temporarily unavailable): leave the
    // message pending so the next sync retries it, but keep flushing the
    // remaining queued messages instead of blocking the whole outbox.
    console.warn('[outbox] transient send failure, will retry later', error)
    return true
  }
}
