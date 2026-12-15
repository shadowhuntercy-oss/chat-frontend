import Dexie from 'dexie'
import {
  listConversationsForUser,
  markConversationRead as markConversationReadApi,
} from '../api/endpoints'
import { iterateMessagePages } from '../api/messages'
import { mapConversation, mapMessage } from '../chat/mappers'
import { registerDeviceIdentity, resolveMessageContent } from '../crypto/e2ee'
import {
  canWriteLocalText,
  decryptStoredText,
  decryptStoredTextForWrite,
  isLocalEncryptionConfigured,
  LocalEncryptionLockedError,
  sealStoredText,
} from '../crypto/localEncryption'
import { db } from '../db/db'
import type { Conversation, Message } from '../store/types'
import {
  clearReadWatermark,
  listReadWatermarks,
  loadReadWatermarks,
  saveMessagePage,
} from './localDb'
import { flushOutbox } from './outbox'
import type { ChatSession } from './session'

const PAGE_SIZE = 100
const LAST_SYNCED_PREFIX = 'lastSyncedAt:'

/** Sync metadata is per account; the local database is shared in a browser. */
function lastSyncedKey(userId: string): string {
  return `${LAST_SYNCED_PREFIX}${userId}`
}

export interface SyncOptions {
  activeConversationId?: string | null
}

// Prevent concurrent sync runs (e.g. page "online" handler + service worker
// background sync, or rapid manual refreshes). Concurrent runs would read the
// same pending outbox rows and send them twice. Later callers wait for the
// in-flight sync, then run one more pass to pick up anything that arrived.
let syncInFlight: Promise<void> | null = null
let syncQueued = false
let queuedOptions: SyncOptions = {}

async function withSyncLock<T>(fn: () => Promise<T>): Promise<T> {
  // Coordinate across tabs and the service worker when available.
  const locks = (globalThis as unknown as { navigator?: { locks?: { request: <R>(name: string, cb: () => Promise<R>) => Promise<R> } } }).navigator?.locks
  if (locks?.request) {
    return locks.request('chat-sync', fn)
  }
  return fn()
}

/**
 * Push everything that happened offline, then pull the user's conversations and
 * walk every conversation's message pages until the cursor is exhausted.
 * Existing messages are only re-fetched until the newest stored timestamp,
 * which makes the first sync a full backfill and later syncs incremental.
 */
export async function syncAll(
  session: ChatSession,
  options: SyncOptions = {},
): Promise<void> {
  if (syncInFlight) {
    // Coalesce concurrent callers into a single follow-up pass so we don't run
    // overlapping flushes while still not dropping a requested sync.
    queuedOptions = { ...queuedOptions, ...options }
    if (!syncQueued) {
      syncQueued = true
      syncInFlight = syncInFlight
        .catch(() => undefined)
        .then(() => {
          syncQueued = false
          const nextOptions = queuedOptions
          queuedOptions = {}
          return withSyncLock(() => syncAllInternal(session, nextOptions))
        })
        .finally(() => {
          if (!syncQueued) syncInFlight = null
        })
    }
    return syncInFlight
  }

  syncInFlight = withSyncLock(() => syncAllInternal(session, options)).finally(() => {
    if (!syncQueued) syncInFlight = null
  })
  return syncInFlight
}

async function syncAllInternal(
  session: ChatSession,
  options: SyncOptions = {},
): Promise<void> {
  // Local protection needs the passcode-derived key in memory. There is no way
  // to write new messages without it, so surface a clear error instead of
  // failing halfway through a sync.
  if (!(await canWriteLocalText())) {
    throw new LocalEncryptionLockedError()
  }

  // Publish this device's public key before pulling messages so other
  // participants can encrypt to it. Best effort: a transient failure must not
  // block the rest of the sync.
  try {
    await registerDeviceIdentity(session.token)
  } catch (error) {
    console.warn('[sync] failed to register device key', error)
  }

  // Push queued writes first so the server state we pull next includes them.
  try {
    await flushOutbox(session)
  } catch (error) {
    console.warn('[sync] failed to flush outgoing messages', error)
  }
  try {
    await flushReadWatermarks(session)
  } catch (error) {
    console.warn('[sync] failed to flush read watermarks', error)
  }

  const responses = await listConversationsForUser(
    session.userId,
    session.token,
  )
  const conversations = responses.map((conversation) =>
    mapConversation(conversation, session.userId),
  )

  await persistConversations(
    conversations,
    options.activeConversationId ?? null,
    session.userId,
  )

  for (const conversation of conversations) {
    await syncConversation(conversation, session)
  }

  await db.meta.put({
    key: lastSyncedKey(session.userId),
    value: new Date().toISOString(),
  })
}

/** Send reads recorded while offline; keep markers that could not be sent. */
async function flushReadWatermarks(session: ChatSession): Promise<void> {
  for (const marker of await listReadWatermarks()) {
    try {
      await markConversationReadApi(
        marker.conversationId,
        { lastReadAt: marker.readAt },
        session.token,
      )
      await clearReadWatermark(marker.conversationId)
    } catch {
      // Leave the marker in place; the next sync retries it.
    }
  }
}

async function persistConversations(
  conversations: Conversation[],
  activeConversationId: string | null,
  currentUserId: string,
): Promise<void> {
  const readWatermarks = await loadReadWatermarks()
  const configured = await isLocalEncryptionConfigured()
  const existingById = new Map(
    (await db.conversations.toArray()).map((conversation) => [
      conversation.id,
      conversation,
    ]),
  )

  // Do all decryption/encryption before opening the transaction; awaiting
  // WebCrypto inside a Dexie transaction would let it commit prematurely.
  const prepared: Conversation[] = []
  for (const incoming of conversations) {
    const existing = existingById.get(incoming.id)
    const serverIsNewer =
      !existing || incoming.updatedAt >= existing.updatedAt
    const readAt = readWatermarks.get(incoming.id)
    // Everything up to readAt was read locally, so a stale server counter
    // must not resurrect the badge before the read reaches the server.
    const locallyRead = Boolean(readAt && incoming.updatedAt <= readAt)
    // Stored previews may be encrypted at rest; compare plaintext only.
    const existingPreview = existing
      ? await decryptStoredText(existing.lastMessage, existing.encrypted)
      : ''
    // The server only stores the E2EE envelope as `lastMessage`. Keep the
    // plaintext preview we already decrypted when it refers to the same send.
    const keepLocalPreview =
      serverIsNewer &&
      incoming.lastMessage === 'Encrypted message' &&
      Boolean(existingPreview) &&
      existingPreview !== 'Encrypted message' &&
      messageIdOnly(existing?.lastMessageId) ===
        messageIdOnly(incoming.lastMessageId)

    const preview = keepLocalPreview
      ? existingPreview
      : serverIsNewer
        ? incoming.lastMessage
        : existingPreview
    const sealedPreview = await sealStoredText(preview, configured)

    prepared.push({
      ...incoming,
      lastMessage: sealedPreview.text,
      encrypted: sealedPreview.encrypted,
      lastMessageId: serverIsNewer
        ? incoming.lastMessageId
        : existing?.lastMessageId,
      updatedAt: serverIsNewer
        ? incoming.updatedAt
        : (existing?.updatedAt ?? incoming.updatedAt),
      unread:
        incoming.id === activeConversationId || locallyRead
          ? 0
          : serverIsNewer
            ? incoming.unread
            : Math.max(existing?.unread ?? 0, incoming.unread),
    })
  }

  await db.transaction('rw', db.conversations, db.messages, async () => {
    const incomingIds = new Set(conversations.map((conversation) => conversation.id))
    const localIds = await db.conversations.toCollection().primaryKeys()
    const removed = localIds.filter((id) => {
      if (incomingIds.has(id)) return false
      const existing = existingById.get(id)
      // Drop conversations that disappeared from this user's server list. Keep
      // rows for other accounts that share this browser profile, so switching
      // accounts or using two tabs does not delete the other user's cache. The
      // UI filters those rows out for the signed-in user.
      return existing?.participants.includes(currentUserId) ?? true
    })

    if (removed.length > 0) {
      await db.conversations.bulkDelete(removed)
      const removedMessages = await db.messages
        .where('conversationId')
        .anyOf(removed)
        .primaryKeys()
      if (removedMessages.length > 0) {
        await db.messages.bulkDelete(removedMessages)
      }
    }

    await db.conversations.bulkPut(prepared)
  })
}

function messageIdOnly(id: string | undefined): string | undefined {
  return id?.replace(/^MESSAGE#/, '')
}

async function syncConversation(
  conversation: Conversation,
  session: ChatSession,
): Promise<void> {
  const newest = await db.messages
    .where('[conversationId+timestamp]')
    .between(
      [conversation.id, Dexie.minKey],
      [conversation.id, Dexie.maxKey],
    )
    .last()

  const newestTimestamp = newest?.timestamp

  for await (const page of iterateMessagePages(
    conversation.id,
    session.token,
    PAGE_SIZE,
  )) {
    if (page.length === 0) break

    const decrypted: Message[] = []
    for (const raw of page) {
      // The server stores E2EE envelopes verbatim. Decrypt before persisting so
      // the local database and live queries only ever see readable text.
      const resolved = await resolveMessageContent({
        content: raw.content,
        conversationId: conversation.id,
        senderId: raw.senderId ?? raw.sender ?? '',
        currentUserId: session.userId,
        token: session.token,
        attachment: raw.attachment,
      })
      decrypted.push({ ...mapMessage(raw, conversation), ...resolved })
    }
    await saveMessagePage(decrypted)

    const oldestTimestamp = page[page.length - 1]?.createdAt
    if (newestTimestamp && oldestTimestamp && oldestTimestamp <= newestTimestamp) {
      break
    }
  }

  await refreshConversationPreview(conversation.id)
}

/**
 * Replace the conversation's latest preview with the decoded text of the newest
 * locally stored message (the server only knows the encrypted envelope).
 */
async function refreshConversationPreview(conversationId: string): Promise<void> {
  const newest = await db.messages
    .where('[conversationId+timestamp]')
    .between([conversationId, Dexie.minKey], [conversationId, Dexie.maxKey])
    .last()
  if (!newest) return

  const conversation = await db.conversations.get(conversationId)
  if (!conversation || conversation.updatedAt > newest.timestamp) return

  const preview = await decryptStoredTextForWrite(newest.text, newest.encrypted)
  const sealedPreview = await sealStoredText(
    preview || (newest.attachment ? '📷 Photo' : ''),
    await isLocalEncryptionConfigured(),
  )
  await db.conversations.update(conversationId, {
    lastMessage: sealedPreview.text,
    encrypted: sealedPreview.encrypted,
    lastMessageId: newest.id,
  })
}

export async function readLastSyncedAt(userId: string): Promise<string | null> {
  const entry = await db.meta.get(lastSyncedKey(userId))
  return typeof entry?.value === 'string' ? entry.value : null
}
