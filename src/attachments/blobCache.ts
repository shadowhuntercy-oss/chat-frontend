import { db, type AttachmentBlob } from '../db/db'

/** Cache the encrypted object bytes exactly as they were uploaded/downloaded. */
export async function putAttachmentBlob(
  id: string,
  bytes: ArrayBuffer,
  mimeType: string,
): Promise<void> {
  await db.blobs.put({
    id,
    bytes,
    mimeType,
    updatedAt: new Date().toISOString(),
  })
}

export async function getAttachmentBlob(
  id: string,
): Promise<AttachmentBlob | undefined> {
  return db.blobs.get(id)
}

export async function deleteAttachmentBlob(id: string): Promise<void> {
  await db.blobs.delete(id)
}

/**
 * A queued attachment is cached under a local id until it reaches S3. Once the
 * object key is known, move the bytes so future renders use the stable key.
 */
export async function moveAttachmentBlob(
  fromId: string,
  toId: string,
): Promise<void> {
  if (fromId === toId) return
  await db.transaction('rw', db.blobs, async () => {
    const blob = await db.blobs.get(fromId)
    if (!blob) return
    await db.blobs.put({ ...blob, id: toId })
    await db.blobs.delete(fromId)
  })
}
