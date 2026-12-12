import Dexie from 'dexie'
import {
  listConversationsForUser,
  markConversationRead as markConversationReadApi,
} from '../api/endpoints'
import { iterateMessagePages } from '../api/messages'
import { mapConversation, mapMessage } from '../chat/mappers'
import { registerDeviceIdentity, resolveMessageContent } from '../crypto/e2ee'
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
const LAST_SYNCED_KEY = 'lastSyncedAt'

export interface SyncOptions {
  activeConversationId?: string | null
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

  await persistConversations(conversations, options.activeConversationId ?? null)

  for (const conversation of conversations) {
    await syncConversation(conversation, session)
  }

  await db.meta.put({
    key: LAST_SYNCED_KEY,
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
): Promise<void> {
  const readWatermarks = await loadReadWatermarks()

  await db.transaction('rw', db.conversations, db.messages, async () => {
    const incomingIds = new Set(conversations.map((conversation) => conversation.id))
    const localIds = await db.conversations.toCollection().primaryKeys()
    const removed = localIds.filter((id) => !incomingIds.has(id))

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

    for (const incoming of conversations) {
      const existing = await db.conversations.get(incoming.id)
      const serverIsNewer =
        !existing || incoming.updatedAt >= existing.updatedAt
      const readAt = readWatermarks.get(incoming.id)
      // Everything up to readAt was read locally, so a stale server counter
      // must not resurrect the badge before the read reaches the server.
      const locallyRead = Boolean(readAt && incoming.updatedAt <= readAt)
      // The server only stores the E2EE envelope as `lastMessage`. Keep the
      // plaintext preview we already decrypted when it refers to the same send.
      const keepLocalPreview =
        serverIsNewer &&
        incoming.lastMessage === 'Encrypted message' &&
        Boolean(existing?.lastMessage) &&
        existing?.lastMessage !== 'Encrypted message' &&
        messageIdOnly(existing?.lastMessageId) ===
          messageIdOnly(incoming.lastMessageId)

      await db.conversations.put({
        ...incoming,
        lastMessage: keepLocalPreview
          ? existing!.lastMessage
          : serverIsNewer
            ? incoming.lastMessage
            : existing.lastMessage,
        lastMessageId: serverIsNewer
          ? incoming.lastMessageId
          : existing.lastMessageId,
        updatedAt: serverIsNewer ? incoming.updatedAt : existing.updatedAt,
        unread:
          incoming.id === activeConversationId || locallyRead
            ? 0
            : serverIsNewer
              ? incoming.unread
              : Math.max(existing?.unread ?? 0, incoming.unread),
      })
    }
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

  await db.conversations.update(conversationId, {
    lastMessage: newest.text,
    lastMessageId: newest.id,
  })
}

export async function readLastSyncedAt(): Promise<string | null> {
  const entry = await db.meta.get(LAST_SYNCED_KEY)
  return typeof entry?.value === 'string' ? entry.value : null
}
