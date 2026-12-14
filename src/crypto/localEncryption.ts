/**
 * Local-at-rest encryption for messages stored in IndexedDB.
 *
 * The database never holds plaintext once protection is enabled:
 * - a random AES-GCM data key encrypts message text and conversation previews,
 * - that data key is wrapped with a key derived from the user's local passcode
 *   (PBKDF2-SHA-256, random salt) and only that wrapped form is persisted,
 * - the unwrapped data key lives in this module's memory and is lost on reload,
 *   logout or an explicit lock.
 *
 * The service worker has its own module instance and no passcode, so it cannot
 * decrypt local data while the page is closed. That is the deliberate tradeoff
 * for at-rest protection.
 */

import { db } from '../db/db'

const CONFIG_KEY = 'localEncryption'
const TEXT_PREFIX = 'lenc:v1:'
const CONFIG_VERSION = 1
const ENVELOPE_VERSION = 1
const PBKDF2_ITERATIONS = 210_000
const SALT_BYTES = 16
const IV_BYTES = 12

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export const LOCAL_DECRYPTION_FAILED_MESSAGE =
  'This message could not be decrypted on this device.'
export const LOCAL_LOCKED_MESSAGE =
  'This message is locked. Enter your passcode to read it.'

export class LocalEncryptionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LocalEncryptionError'
  }
}

export class LocalEncryptionLockedError extends LocalEncryptionError {
  constructor() {
    super('Local messages are locked. Enter your passcode to unlock them.')
    this.name = 'LocalEncryptionLockedError'
  }
}

export class WrongPasscodeError extends LocalEncryptionError {
  constructor() {
    super('Incorrect passcode.')
    this.name = 'WrongPasscodeError'
  }
}

export interface LocalEncryptionConfig {
  version: 1
  algorithm: 'PBKDF2-SHA256+A256GCM'
  iterations: number
  salt: string
  wrappedKey: { iv: string; ct: string }
  createdAt: string
}

interface LocalEnvelope {
  v: 1
  iv: string
  ct: string
}

/** Unwrapped data key. Stored only in memory, never in IndexedDB. */
let dataKey: CryptoKey | null = null

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/')
  const remainder = padded.length % 4
  return base64ToBytes(remainder ? padded + '='.repeat(4 - remainder) : padded)
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length))
}

function isConfig(value: unknown): value is LocalEncryptionConfig {
  if (!value || typeof value !== 'object') return false
  const config = value as Partial<LocalEncryptionConfig>
  return (
    config.version === CONFIG_VERSION &&
    config.algorithm === 'PBKDF2-SHA256+A256GCM' &&
    typeof config.iterations === 'number' &&
    config.iterations >= 1 &&
    typeof config.salt === 'string' &&
    !!config.wrappedKey &&
    typeof config.wrappedKey.iv === 'string' &&
    typeof config.wrappedKey.ct === 'string' &&
    typeof config.createdAt === 'string'
  )
}

export async function readLocalEncryptionConfig(): Promise<LocalEncryptionConfig | null> {
  const entry = await db.meta.get(CONFIG_KEY)
  return isConfig(entry?.value) ? entry.value : null
}

export async function isLocalEncryptionConfigured(): Promise<boolean> {
  return (await readLocalEncryptionConfig()) !== null
}

export function isLocalEncryptionUnlocked(): boolean {
  return dataKey !== null
}

export interface LocalEncryptionState {
  configured: boolean
  unlocked: boolean
}

export async function getLocalEncryptionState(): Promise<LocalEncryptionState> {
  return {
    configured: await isLocalEncryptionConfigured(),
    unlocked: isLocalEncryptionUnlocked(),
  }
}

function deriveKek(
  passcode: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
): Promise<CryptoKey> {
  return (async () => {
    const baseKey = await crypto.subtle.importKey(
      'raw',
      encoder.encode(passcode),
      'PBKDF2',
      false,
      ['deriveKey'],
    )
    return crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt,
        iterations,
        hash: 'SHA-256',
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['wrapKey', 'unwrapKey'],
    )
  })()
}

/** Create the local passcode and enable at-rest encryption. */
export async function setupLocalEncryption(passcode: string): Promise<void> {
  if (!passcode) throw new LocalEncryptionError('A passcode is required.')
  if (await isLocalEncryptionConfigured()) {
    throw new LocalEncryptionError('Local message protection is already set up.')
  }

  const salt = randomBytes(SALT_BYTES)
  const kek = await deriveKek(passcode, salt, PBKDF2_ITERATIONS)

  // The data key is extractable only long enough to wrap it, then the in-memory
  // copy is re-imported as non-extractable.
  const dataKeyToWrap = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  )
  const rawDataKey = new Uint8Array(
    await crypto.subtle.exportKey('raw', dataKeyToWrap),
  )
  const wrapIv = randomBytes(IV_BYTES)
  const wrapped = await crypto.subtle.wrapKey('raw', dataKeyToWrap, kek, {
    name: 'AES-GCM',
    iv: wrapIv,
  })
  rawDataKey.fill(0)

  const inMemoryKey = await crypto.subtle.importKey(
    'raw',
    await crypto.subtle.exportKey('raw', dataKeyToWrap),
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt'],
  )

  const config: LocalEncryptionConfig = {
    version: CONFIG_VERSION,
    algorithm: 'PBKDF2-SHA256+A256GCM',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    wrappedKey: {
      iv: bytesToBase64(wrapIv),
      ct: bytesToBase64(new Uint8Array(wrapped)),
    },
    createdAt: new Date().toISOString(),
  }

  await db.meta.put({ key: CONFIG_KEY, value: config })
  dataKey = inMemoryKey
}

/** Unwrap the data key with the user's passcode for this session. */
export async function unlockLocalEncryption(passcode: string): Promise<void> {
  const config = await readLocalEncryptionConfig()
  if (!config) {
    throw new LocalEncryptionError('Local message protection is not set up.')
  }

  try {
    const salt = base64ToBytes(config.salt)
    const kek = await deriveKek(passcode, salt, config.iterations)
    const key = await crypto.subtle.unwrapKey(
      'raw',
      base64ToBytes(config.wrappedKey.ct),
      kek,
      { name: 'AES-GCM', iv: base64ToBytes(config.wrappedKey.iv) },
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    )
    dataKey = key
  } catch {
    // AES-GCM authentication failure: the passcode is wrong (or the wrapped
    // key is corrupt). Do not distinguish those cases to the user.
    throw new WrongPasscodeError()
  }
}

/** Drop the in-memory key. The wrapped key stays in IndexedDB. */
export function lockLocalEncryption(): void {
  dataKey = null
}

/** Delete the local passcode configuration and lock. */
export async function resetLocalEncryption(): Promise<void> {
  dataKey = null
  await db.meta.delete(CONFIG_KEY)
}

export function isLocalEncryptedText(text: string): boolean {
  return text.startsWith(TEXT_PREFIX)
}

function parseEnvelope(text: string): LocalEnvelope | null {
  if (!isLocalEncryptedText(text)) return null
  const payload = text.slice(TEXT_PREFIX.length)
  try {
    // Current rows store base64url(JSON) so the ciphertext metadata has no `{`
    // to confuse the E2EE envelope detector. Accept raw JSON too so any row
    // written by an earlier build remains readable.
    let parsed: Partial<LocalEnvelope>
    try {
      parsed = JSON.parse(payload) as Partial<LocalEnvelope>
    } catch {
      parsed = JSON.parse(
        decoder.decode(base64UrlToBytes(payload)),
      ) as Partial<LocalEnvelope>
    }
    if (
      parsed.v !== ENVELOPE_VERSION ||
      typeof parsed.iv !== 'string' ||
      typeof parsed.ct !== 'string'
    ) {
      return null
    }
    return parsed as LocalEnvelope
  } catch {
    return null
  }
}

/** True once at-rest protection exists and the current session can write. */
export async function canWriteLocalText(): Promise<boolean> {
  const configured = await isLocalEncryptionConfigured()
  return !configured || isLocalEncryptionUnlocked()
}

/**
 * Prepare a value for storage.
 *
 * When local protection is enabled the text is encrypted and `encrypted: true`
 * is returned; otherwise the caller keeps whatever it had (legacy plaintext,
 * or the server's E2EE flag) and no encryption happens.
 */
export async function sealStoredText(
  text: string,
  configured: boolean,
): Promise<{ text: string; encrypted?: boolean }> {
  if (!text || !configured) return { text }
  if (!dataKey) throw new LocalEncryptionLockedError()
  return { text: await encryptLocalText(text), encrypted: true }
}

/**
 * Decrypt a stored value for display. Rows written before local protection
 * existed (including E2EE messages stored as plaintext) have no `lenc:` prefix
 * and are returned untouched. While locked, a placeholder is returned instead
 * of throwing so live queries keep working.
 */
export async function decryptStoredText(
  text: string,
  encrypted?: boolean,
): Promise<string> {
  if (!encrypted || !isLocalEncryptedText(text)) return text
  if (!dataKey) return LOCAL_LOCKED_MESSAGE
  return decryptLocalText(text)
}

/**
 * Decrypt a stored value for use by a write path (for example, re-sending a
 * queued message). Unlike {@link decryptStoredText}, this throws when the
 * database is locked so callers never send a placeholder as real content.
 */
export async function decryptStoredTextForWrite(
  text: string,
  encrypted?: boolean,
): Promise<string> {
  if (!encrypted || !isLocalEncryptedText(text)) return text
  if (!dataKey) throw new LocalEncryptionLockedError()
  return decryptLocalText(text)
}

export async function encryptLocalText(text: string): Promise<string> {
  if (!text) return text
  if (!dataKey) throw new LocalEncryptionLockedError()

  const iv = randomBytes(IV_BYTES)
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    dataKey,
    encoder.encode(text),
  )
  const envelope: LocalEnvelope = {
    v: ENVELOPE_VERSION,
    iv: bytesToBase64Url(iv),
    ct: bytesToBase64Url(new Uint8Array(ciphertext)),
  }
  return `${TEXT_PREFIX}${bytesToBase64Url(encoder.encode(JSON.stringify(envelope)))}`
}

export async function decryptLocalText(text: string): Promise<string> {
  if (!isLocalEncryptedText(text)) return text

  const envelope = parseEnvelope(text)
  if (!envelope) return LOCAL_DECRYPTION_FAILED_MESSAGE
  if (!dataKey) throw new LocalEncryptionLockedError()

  try {
    const plaintext = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: base64UrlToBytes(envelope.iv),
      },
      dataKey,
      base64UrlToBytes(envelope.ct),
    )
    return decoder.decode(plaintext)
  } catch {
    return LOCAL_DECRYPTION_FAILED_MESSAGE
  }
}
