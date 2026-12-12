import { db } from '../db/db'

export interface ChatSession {
  userId: string
  token: string
}

const SESSION_KEY = 'session'

/**
 * The service worker cannot read localStorage. Mirror the signed-in session
 * into IndexedDB so push/background-sync handlers can call the API too.
 */
export async function saveSession(session: ChatSession): Promise<void> {
  await db.meta.put({ key: SESSION_KEY, value: session })
}

export async function loadSession(): Promise<ChatSession | null> {
  const entry = await db.meta.get(SESSION_KEY)
  const value = entry?.value as Partial<ChatSession> | undefined
  if (!value?.userId || !value?.token) return null
  return { userId: value.userId, token: value.token }
}

export async function clearSession(): Promise<void> {
  await db.meta.delete(SESSION_KEY)
}
