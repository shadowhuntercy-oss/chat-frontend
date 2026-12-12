/**
 * Pure helpers for parsing the client-side encrypted message envelope.
 *
 * Kept separate from the crypto implementation so data mappers can detect an
 * encrypted preview without importing IndexedDB or the API client.
 */
export interface WrappedMessageKey {
  iv: string
  ct: string
}

export interface MessageEnvelope {
  v: 1
  alg: 'P256-ECDH+A256GCM'
  from: string
  iv: string
  ct: string
  keys: Record<string, Record<string, WrappedMessageKey>>
}

/** Parse an encrypted envelope, or return null for legacy plaintext content. */
export function parseEnvelope(content: string): MessageEnvelope | null {
  if (!content.startsWith('{')) return null
  try {
    const parsed = JSON.parse(content) as Partial<MessageEnvelope>
    if (
      parsed.v !== 1 ||
      parsed.alg !== 'P256-ECDH+A256GCM' ||
      typeof parsed.from !== 'string' ||
      typeof parsed.iv !== 'string' ||
      typeof parsed.ct !== 'string' ||
      !parsed.keys ||
      typeof parsed.keys !== 'object'
    ) {
      return null
    }
    return parsed as MessageEnvelope
  } catch {
    return null
  }
}

export function isEncryptedEnvelope(content: string): boolean {
  return parseEnvelope(content) !== null
}

/** Placeholder shown when a message cannot be decrypted on this device. */
export const UNDECRYPTABLE_MESSAGE =
  'This message could not be decrypted on this device.'
