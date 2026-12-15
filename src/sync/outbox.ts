import {
  sendMessage as sendMessageApi,
  sendMessagesBulk as sendMessagesBulkApi,
} from '../api/endpoints'
import { ApiError } from '../api/http'
import type { LinkPreview, MessageAttachment, MessageResponse } from '../api/types'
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
import type { Conversation, Message } from '../store/types'
import type { ChatSession } from './session'

/**
 * The API accepts at most this many messages per bulk request. Larger outboxes
 * are flushed in timestamp order, one chunk at a time.
 */
const MAX_BULK_SIZE = 25

/**
 * Client errors that should be retried instead of marking the message as
 * permanently failed: expired token, request timeout, early hints and rate
 * limiting can all succeed on a later sync.
 */
const RETRYABLE_CLIENT_STATUSES = new Set([401, 408, 425, 429])

/** Client-side id for a message that has not reached the server yet. */
export function createLocalMessageId(): string {
  return `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

interface PreparedMessage {
  /** The pending row that is currently stored in Dexie. */
  original: Message
  conversation: Conversation
  /** E2EE envelope ready for the API. */
  content: string
  attachment?: MessageAttachment
  /** Readable message text, kept locally after the server echoes ciphertext. */
  plaintext: string
  /** Link metadata resolved when the message was composed. */
  linkPreview?: LinkPreview
}

type PrepareResult =
  | { status: 'ready'; value: PreparedMessage }
  /** Permanently bad message (missing conversation/blob or a rejected upload). */
  | { status: 'skip' }
  /** Transient failure: stop sending newer messages so order is preserved. */
  | { status: 'stop' }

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
 * Send every queued message, oldest first, in as few requests as possible.
 *
 * The messages are sorted by their original compose timestamp and submitted in
 * that order, so the server persists them with the same order even after the
 * device was offline for a while. A transient failure stops the flush: later
 * messages must not overtake an earlier one that still has to be retried.
 */
export async function flushOutbox(session: ChatSession): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return

  const queued = await db.messages
    .where('status')
    .anyOf('pending', 'failed')
    .sortBy('timestamp')

  // The database is shared by every account used in this browser profile.
  // Only flush messages composed by the signed-in user.
  const mine = queued.filter((message) => message.senderId === session.userId)
  if (mine.length === 0) return

  let index = 0
  while (index < mine.length) {
    const batch: PreparedMessage[] = []
    let stopped = false

    // Prepare sequentially: attachments upload and E2EE encryption must finish
    // before the single bulk request can be sent.
    while (index < mine.length && batch.length < MAX_BULK_SIZE) {
      const message = mine[index]
      index++

      const result = await prepareMessage(session, message)
      if (result.status === 'ready') {
        batch.push(result.value)
      } else if (result.status === 'stop') {
        stopped = true
        break
      }
      // `skip` means the message was marked failed or has nothing to send, so
      // the next one can still be flushed.
    }

    if (batch.length > 0) {
      const shouldContinue = await sendBatch(session, batch)
      if (!shouldContinue) return
    }

    // A transient failure on an earlier message must block newer messages in
    // later chunks too, otherwise the server order would not match compose time.
    if (stopped) return
  }
}

/**
 * Turn an offline row into the exact payload the API expects. The attachment is
 * uploaded first if it still lives under a local id.
 */
async function prepareMessage(
  session: ChatSession,
  message: Message,
): Promise<PrepareResult> {
  try {
    const conversation = await db.conversations.get(message.conversationId)
    if (!conversation) {
      await markFailed(message)
      return { status: 'skip' }
    }

    // The queued text may be encrypted at rest. Decrypt before wrapping it in
    // an E2EE envelope, then seal it again for local storage after delivery.
    const plaintext = await decryptStoredTextForWrite(
      message.text,
      message.encrypted,
    )

    let attachment = message.attachment
    if (attachment && !attachment.key) {
      // Image bytes are cached locally under a local id until they reach S3.
      const blob = attachment.localId
        ? await getAttachmentBlob(attachment.localId)
        : undefined
      if (!blob) {
        await markFailed(message)
        return { status: 'skip' }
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

    return {
      status: 'ready',
      value: {
        original: message,
        conversation,
        content,
        attachment,
        plaintext,
        ...(message.linkPreview ? { linkPreview: message.linkPreview } : {}),
      },
    }
  } catch (error) {
    if (error instanceof EncryptionError) {
      // Recipients may not have registered a device key yet. Keep the message
      // queued and retry on a later sync instead of failing it permanently.
      console.warn('[outbox] cannot encrypt queued message yet', error)
      return { status: 'stop' }
    }
    if (isPermanentClientError(error)) {
      await markFailed(message)
      return { status: 'skip' }
    }
    console.warn('[outbox] transient prepare failure, will retry later', error)
    return { status: 'stop' }
  }
}

/**
 * Send one chunk in a single request. If the server rejects the batch as a
 * whole, fall back to individual sends so one invalid message does not discard
 * every valid message next to it.
 */
async function sendBatch(
  session: ChatSession,
  batch: PreparedMessage[],
): Promise<boolean> {
  try {
    const response = await sendMessagesBulkApi(
      batch.map((prepared) => toBulkItem(prepared)),
      session.token,
    )
    await persistBatch(batch, response.messages)
    return true
  } catch (error) {
    if (isPermanentClientError(error)) {
      console.warn('[outbox] bulk send rejected, retrying individually', error)
      return sendBatchIndividually(session, batch)
    }
    // Network, 5xx or auth problems: leave everything pending and retry later.
    console.warn('[outbox] bulk send failed, will retry later', error)
    return false
  }
}

async function sendBatchIndividually(
  session: ChatSession,
  batch: PreparedMessage[],
): Promise<boolean> {
  for (const prepared of batch) {
    try {
      const response = await sendMessageApi(
        prepared.original.conversationId,
        toSendBody(prepared),
        session.token,
      )
      await persistDelivered(prepared, response)
    } catch (error) {
      if (isPermanentClientError(error)) {
        await markFailed(prepared.original)
        continue
      }
      console.warn('[outbox] transient send failure, will retry later', error)
      return false
    }
  }
  return true
}

/** Store each server acknowledgement and replace its local pending row. */
async function persistBatch(
  batch: PreparedMessage[],
  responses: Array<MessageResponse & { clientMessageId?: string }>,
): Promise<void> {
  const byClientId = new Map<string, MessageResponse>()
  for (const response of responses) {
    if (response.clientMessageId) {
      byClientId.set(response.clientMessageId, response)
    }
  }

  for (let index = 0; index < batch.length; index++) {
    const prepared = batch[index]
    const response =
      byClientId.get(prepared.original.id) ?? responses[index] ?? null
    if (!response) {
      // Keep the row pending; the next sync can try again rather than losing it.
      console.warn('[outbox] server did not acknowledge queued message', {
        id: prepared.original.id,
      })
      continue
    }
    await persistDelivered(prepared, response)
  }
}

async function persistDelivered(
  prepared: PreparedMessage,
  response: MessageResponse,
): Promise<void> {
  const configured = await isLocalEncryptionConfigured()
  const sealedText = await sealStoredText(prepared.plaintext, configured)
  const sealedPreview = await sealStoredText(
    prepared.plaintext || (prepared.attachment ? '📷 Photo' : ''),
    configured,
  )
  const delivered: Message = {
    ...mapMessage(response, prepared.conversation),
    text: sealedText.text,
    ...(sealedText.encrypted !== undefined
      ? { encrypted: sealedText.encrypted }
      : {}),
    ...(prepared.attachment
      ? { attachment: response.attachment ?? prepared.attachment }
      : {}),
    ...(response.linkPreview ?? prepared.linkPreview
      ? { linkPreview: response.linkPreview ?? prepared.linkPreview }
      : {}),
  }

  await db.transaction('rw', db.messages, db.conversations, async () => {
    await db.messages.delete(prepared.original.id)
    await db.messages.put(delivered)

    const current = await db.conversations.get(prepared.original.conversationId)
    if (!current) return

    const isNewest = current.updatedAt <= delivered.timestamp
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
}

function toSendBody(prepared: PreparedMessage) {
  return {
    content: prepared.content,
    encrypted: true,
    ...(prepared.attachment
      ? { attachment: stripLocalAttachment(prepared.attachment) }
      : {}),
    ...(prepared.linkPreview ? { linkPreview: prepared.linkPreview } : {}),
  }
}

function toBulkItem(prepared: PreparedMessage) {
  return {
    conversationId: prepared.original.conversationId,
    content: prepared.content,
    encrypted: true,
    createdAt: prepared.original.timestamp,
    clientMessageId: prepared.original.id,
    ...(prepared.attachment
      ? { attachment: stripLocalAttachment(prepared.attachment) }
      : {}),
    ...(prepared.linkPreview ? { linkPreview: prepared.linkPreview } : {}),
  }
}

/** `localId` only exists on this device; the server schema does not accept it. */
function stripLocalAttachment(attachment: MessageAttachment): MessageAttachment {
  const { localId: _localId, ...rest } = attachment
  return rest
}

async function markFailed(message: Message): Promise<void> {
  await db.messages.update(message.id, { status: 'failed' })
}

function isPermanentClientError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status >= 400 &&
    error.status < 500 &&
    !RETRYABLE_CLIENT_STATUSES.has(error.status)
  )
}
