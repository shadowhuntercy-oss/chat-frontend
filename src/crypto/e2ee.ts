import { getPublicKeys, registerDeviceKey } from '../api/endpoints'
import type { DevicePublicKey, MessageAttachment } from '../api/types'
import { db } from '../db/db'

import {
  isEncryptedEnvelope,
  parseEnvelope,
  UNDECRYPTABLE_MESSAGE,
  type MessageEnvelope,
} from './envelope'

/**
 * Client-side end-to-end encryption.
 *
 * Every browser profile has one ECDH P-256 device key pair. The private key is
 * stored as a non-extractable `CryptoKey` in IndexedDB and never leaves the
 * device. The public key is registered with the server so other participants
 * can wrap a per-message AES key for this device.
 *
 * Message envelope (stored verbatim on the server):
 * {
 *   v: 1,
 *   alg: "P256-ECDH+A256GCM",
 *   from: "<sender device id>",
 *   iv, ct,                       // AES-GCM ciphertext of the plaintext
 *   keys: { [userId]: { [deviceId]: { iv, ct } } } // wrapped message key
 * }
 */

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const DEVICE_ID_KEY = 'e2ee:deviceId'
const PRIVATE_KEY_KEY = 'e2ee:privateKey'
const PUBLIC_KEY_KEY = 'e2ee:publicKey'
const DEVICE_KEYS_PREFIX = 'e2ee:deviceKeys:'
const SALT = encoder.encode('ionic-messenger/e2ee/salt/v1')
const KEY_CACHE_TTL = 5 * 60 * 1000

export interface DeviceIdentity {
  deviceId: string
  /** ECDH public key as JWK JSON. */
  publicKey: string
  privateKey: CryptoKey
}

export class EncryptionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EncryptionError'
  }
}

let identityPromise: Promise<DeviceIdentity> | null = null
const deviceKeyCache = new Map<
  string,
  { keys: DevicePublicKey[]; fetchedAt: number }
>()
const wrappingKeyCache = new Map<string, CryptoKey>()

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

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length))
}

async function readIdentity(): Promise<DeviceIdentity | null> {
  const [deviceIdEntry, privateKeyEntry, publicKeyEntry] = await Promise.all([
    db.meta.get(DEVICE_ID_KEY),
    db.meta.get(PRIVATE_KEY_KEY),
    db.meta.get(PUBLIC_KEY_KEY),
  ])
  const deviceId = deviceIdEntry?.value
  const privateKey = privateKeyEntry?.value
  const publicKey = publicKeyEntry?.value
  if (
    typeof deviceId !== 'string' ||
    typeof publicKey !== 'string' ||
    !(privateKey instanceof CryptoKey)
  ) {
    return null
  }
  return { deviceId, publicKey, privateKey }
}

async function generateIdentity(): Promise<DeviceIdentity> {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveKey', 'deriveBits'],
  )
  const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey)
  const privateJwk = await crypto.subtle.exportKey('jwk', pair.privateKey)

  // Re-import the private key as non-extractable so callers (and XSS) cannot
  // export it back out of IndexedDB.
  const privateKey = await crypto.subtle.importKey(
    'jwk',
    privateJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveKey', 'deriveBits'],
  )

  return {
    deviceId: crypto.randomUUID(),
    publicKey: JSON.stringify(publicJwk),
    privateKey,
  }
}

async function loadOrCreateIdentity(): Promise<DeviceIdentity> {
  const existing = await readIdentity()
  if (existing) return existing

  const generated = await generateIdentity()
  // Serialize the check-and-write across tabs and the service worker so two
  // contexts cannot race and overwrite each other's private key.
  return db.transaction('rw', db.meta, async () => {
    const raced = await readIdentity()
    if (raced) return raced

    await db.meta.bulkPut([
      { key: DEVICE_ID_KEY, value: generated.deviceId },
      { key: PRIVATE_KEY_KEY, value: generated.privateKey },
      { key: PUBLIC_KEY_KEY, value: generated.publicKey },
    ])
    return generated
  })
}

export function getOrCreateDeviceIdentity(): Promise<DeviceIdentity> {
  if (!identityPromise) {
    identityPromise = loadOrCreateIdentity().catch((error) => {
      identityPromise = null
      throw error
    })
  }
  return identityPromise
}

/** Ensure the server knows this device's public key. */
export async function registerDeviceIdentity(
  token: string,
): Promise<DeviceIdentity> {
  const identity = await getOrCreateDeviceIdentity()
  await registerDeviceKey(
    { deviceId: identity.deviceId, publicKey: identity.publicKey },
    token,
  )
  return identity
}

async function readCachedDeviceKeys(
  userId: string,
): Promise<DevicePublicKey[]> {
  const entry = await db.meta.get(`${DEVICE_KEYS_PREFIX}${userId}`)
  const value = entry?.value as
    | { keys?: DevicePublicKey[]; fetchedAt?: number }
    | undefined
  return value?.keys ?? []
}

/**
 * Load participants' device public keys, preferring the network and falling
 * back to the last known set when offline.
 */
export async function loadDeviceKeys(
  userIds: string[],
  token: string,
): Promise<Record<string, DevicePublicKey[]>> {
  const uniqueIds = Array.from(new Set(userIds))
  const now = Date.now()
  const staleIds = uniqueIds.filter((id) => {
    const cached = deviceKeyCache.get(id)
    return !cached || now - cached.fetchedAt > KEY_CACHE_TTL
  })

  if (staleIds.length > 0) {
    try {
      const response = await getPublicKeys(staleIds, token)
      for (const id of staleIds) {
        const keys = response.keys[id] ?? []
        // Retry soon when a participant has not registered a device yet, so a
        // newly opened app can receive messages without waiting for the TTL.
        const fetchedAt = keys.length > 0 ? now : 0
        deviceKeyCache.set(id, { keys, fetchedAt })
        await db.meta.put({
          key: `${DEVICE_KEYS_PREFIX}${id}`,
          value: { keys, fetchedAt },
        })
      }
    } catch {
      // Offline or server unavailable: use whatever was cached locally.
      for (const id of staleIds) {
        if (deviceKeyCache.has(id)) continue
        const keys = await readCachedDeviceKeys(id)
        deviceKeyCache.set(id, { keys, fetchedAt: 0 })
      }
    }
  }

  const result: Record<string, DevicePublicKey[]> = {}
  for (const id of uniqueIds) {
    result[id] = deviceKeyCache.get(id)?.keys ?? []
  }
  return result
}

async function importPublicKey(publicKey: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'jwk',
    JSON.parse(publicKey) as JsonWebKey,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  )
}

interface DerivationContext {
  conversationId: string
  senderId: string
  senderDeviceId: string
  recipientUserId: string
  recipientDeviceId: string
}

function derivationInfo(context: DerivationContext): Uint8Array<ArrayBuffer> {
  return encoder.encode(
    [
      'ionic-messenger/e2ee/v1',
      context.conversationId,
      context.senderId,
      context.senderDeviceId,
      context.recipientUserId,
      context.recipientDeviceId,
    ].join('|'),
  )
}

async function deriveWrappingKey(
  privateKey: CryptoKey,
  recipientPublicKey: CryptoKey,
  context: DerivationContext,
): Promise<CryptoKey> {
  const shared = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: recipientPublicKey },
    privateKey,
    256,
  )
  const hkdfKey = await crypto.subtle.importKey('raw', shared, 'HKDF', false, [
    'deriveKey',
  ])
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: SALT,
      info: derivationInfo(context),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/** Encrypt a message for every device of every participant. */
export async function encryptMessage(params: {
  plaintext: string
  conversationId: string
  senderId: string
  participantIds: string[]
  token: string
}): Promise<string> {
  const { plaintext, conversationId, senderId, token } = params
  // The sender is always a recipient of their own envelope so their other
  // devices (or a reinstall that kept the key) can read the message.
  const participantIds = Array.from(new Set([senderId, ...params.participantIds]))
  const identity = await getOrCreateDeviceIdentity()
  const keysByUser = await loadDeviceKeys(participantIds, token)

  const ownKeys = keysByUser[senderId] ?? []
  if (!ownKeys.some((key) => key.deviceId === identity.deviceId)) {
    keysByUser[senderId] = [
      ...ownKeys,
      { deviceId: identity.deviceId, publicKey: identity.publicKey },
    ]
  }

  const recipients: Array<
    DevicePublicKey & { userId: string }
  > = []
  const missing: string[] = []
  for (const userId of new Set(participantIds)) {
    const devices = keysByUser[userId] ?? []
    if (devices.length === 0) {
      missing.push(userId)
      continue
    }
    for (const device of devices) {
      recipients.push({ userId, ...device })
    }
  }

  // A participant may not have opened the app yet, so they have no device key
  // to wrap the message key for. Do not block the whole send: encrypt for every
  // device that exists (the sender's own identity is always included above) and
  // let keyless participants see the usual "could not be decrypted" placeholder.
  // They will be able to read future messages once they register a key.
  if (missing.length > 0) {
    console.warn(
      '[e2ee] encrypting without device keys for: ' + missing.join(', '),
    )
  }
  if (recipients.length === 0) {
    throw new EncryptionError('No device keys are available to encrypt to.')
  }

  const messageKey = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  )
  const iv = randomBytes(12)
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    messageKey,
    encoder.encode(plaintext),
  )
  const rawMessageKey = await crypto.subtle.exportKey('raw', messageKey)

  const keys: MessageEnvelope['keys'] = {}
  for (const recipient of recipients) {
    const wrappingKey = await deriveWrappingKey(
      identity.privateKey,
      await importPublicKey(recipient.publicKey),
      {
        conversationId,
        senderId,
        senderDeviceId: identity.deviceId,
        recipientUserId: recipient.userId,
        recipientDeviceId: recipient.deviceId,
      },
    )
    const wrapIv = randomBytes(12)
    const wrapped = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: wrapIv },
      wrappingKey,
      rawMessageKey,
    )
    keys[recipient.userId] ??= {}
    keys[recipient.userId][recipient.deviceId] = {
      iv: bytesToBase64(wrapIv),
      ct: bytesToBase64(new Uint8Array(wrapped)),
    }
  }

  const envelope: MessageEnvelope = {
    v: 1,
    alg: 'P256-ECDH+A256GCM',
    from: identity.deviceId,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ciphertext)),
    keys,
  }
  return JSON.stringify(envelope)
}

/** Decrypt a message for this device. Returns null when it cannot be read. */
export async function decryptMessage(params: {
  content: string
  conversationId: string
  senderId: string
  currentUserId: string
  token: string
}): Promise<string | null> {
  const { content, conversationId, senderId, currentUserId, token } = params
  const envelope = parseEnvelope(content)
  if (!envelope) return content

  const identity = await getOrCreateDeviceIdentity()
  const ownWrappedKey = envelope.keys[currentUserId]?.[identity.deviceId]
  if (!ownWrappedKey) return null

  const senderKeys = await loadDeviceKeys([senderId], token)
  let senderDevice = senderKeys[senderId]?.find(
    (device) => device.deviceId === envelope.from,
  )
  if (
    !senderDevice &&
    senderId === currentUserId &&
    envelope.from === identity.deviceId
  ) {
    senderDevice = {
      deviceId: identity.deviceId,
      publicKey: identity.publicKey,
    }
  }
  if (!senderDevice) return null

  const cacheKey = [
    conversationId,
    senderId,
    envelope.from,
    currentUserId,
    identity.deviceId,
  ].join('|')

  try {
    let wrappingKey = wrappingKeyCache.get(cacheKey)
    if (!wrappingKey) {
      wrappingKey = await deriveWrappingKey(
        identity.privateKey,
        await importPublicKey(senderDevice.publicKey),
        {
          conversationId,
          senderId,
          senderDeviceId: envelope.from,
          recipientUserId: currentUserId,
          recipientDeviceId: identity.deviceId,
        },
      )
      wrappingKeyCache.set(cacheKey, wrappingKey)
    }

    const rawMessageKey = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(ownWrappedKey.iv) },
      wrappingKey,
      base64ToBytes(ownWrappedKey.ct),
    )
    const messageKey = await crypto.subtle.importKey(
      'raw',
      rawMessageKey,
      { name: 'AES-GCM' },
      false,
      ['decrypt'],
    )
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(envelope.iv) },
      messageKey,
      base64ToBytes(envelope.ct),
    )
    return decoder.decode(plaintext)
  } catch (error) {
    console.warn('[e2ee] failed to decrypt message', error)
    return null
  }
}

/**
 * Turn server content into displayable text:
 * - legacy plaintext is returned unchanged;
 * - encrypted envelopes are decrypted for this device;
 * - for image messages the envelope carries a JSON payload with the caption
 *   and the attachment key;
 * - anything undecryptable becomes a placeholder instead of leaking the
 *   envelope JSON into the UI.
 */
export async function resolveMessageContent(params: {
  content: string
  conversationId: string
  senderId: string
  currentUserId: string
  token?: string | null
  attachment?: MessageAttachment
}): Promise<{ text: string; encrypted: boolean; attachmentKey?: string }> {
  if (!isEncryptedEnvelope(params.content)) {
    return { text: params.content, encrypted: false }
  }
  if (!params.token) {
    return { text: UNDECRYPTABLE_MESSAGE, encrypted: true }
  }

  const decrypted = await decryptMessage({ ...params, token: params.token })
  if (decrypted === null) {
    return { text: UNDECRYPTABLE_MESSAGE, encrypted: true }
  }

  // Message was successfully decrypted; the text is now plain and does not
  // carry local encryption (lenc:v1:). Mark as unencrypted so the UI can
  // display it without requiring the passcode, and so saveMessagePage does
  // not re-apply a local encryption wrapper.
  return { text: decrypted, encrypted: false }
}
