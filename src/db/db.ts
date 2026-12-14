import Dexie, { type EntityTable } from 'dexie'
import type { Conversation, Message } from '../store/types'

export interface MetaEntry {
  key: string
  value: unknown
}

/**
 * Cached attachment bytes. The payload is the same (optionally E2EE) object
 * that lives in S3, so clearing the cache never loses the only copy of a sent
 * image: the next render can download it again via a presigned URL.
 */
export interface AttachmentBlob {
  /** S3 object key, or a local id while a queued attachment waits to upload. */
  id: string
  bytes: ArrayBuffer
  /** Original image MIME type used when the decrypted bytes are rendered. */
  mimeType: string
  updatedAt: string
}

/**
 * Shared local IndexedDB database. Both the React app and the service worker import this
 * module, so the schema/migrations run in whichever context opens the database
 * first (including the service worker during activate/push).
 */
export const db = new Dexie('ionic-messenger-chat') as Dexie & {
  conversations: EntityTable<Conversation, 'id'>
  messages: EntityTable<Message, 'id'>
  blobs: EntityTable<AttachmentBlob, 'id'>
  meta: EntityTable<MetaEntry, 'key'>
}

// v1 shipped during early offline development; keep it so an already-open
// tablet/laptop upgrades instead of failing with a VersionError.
db.version(1).stores({
  conversations: 'id, updatedAt',
  messages: 'id, conversationId, [conversationId+timestamp], timestamp',
  meta: 'key',
})

// v2 adds the outbox (`status`) index used to flush messages composed offline.
db.version(2).stores({
  conversations: 'id, updatedAt',
  messages: 'id, conversationId, [conversationId+timestamp], timestamp, status',
  meta: 'key',
})

// v3 adds the image attachment cache.
db.version(3).stores({
  conversations: 'id, updatedAt',
  messages: 'id, conversationId, [conversationId+timestamp], timestamp, status',
  blobs: 'id',
  meta: 'key',
})

/** Opens the database and runs pending schema migrations. */
export async function openChatDatabase(): Promise<void> {
  if (!db.isOpen()) {
    await db.open()
  }
}
