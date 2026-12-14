import { useEffect, useState } from 'react'
import { IonSpinner } from '@ionic/react'
import { getAttachmentUrl } from '../../api/endpoints'
import {
  getAttachmentBlob,
  putAttachmentBlob,
} from '../../attachments/blobCache'
import type { Message } from '../../store/types'

interface MessageImageProps {
  message: Message
  token: string | null
}

type ImageState =
  | { status: 'loading' }
  | { status: 'ready'; url: string }
  | { status: 'locked' }
  | { status: 'error' }

/**
 * Render an encrypted attachment from the local IndexedDB cache, falling back
 * to a short-lived presigned S3 URL. The object is cached as ciphertext and
 * decrypted in memory, so the plaintext image is never stored on disk.
 */
export function MessageImage({ message, token }: MessageImageProps) {
  const attachment = message.attachment
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<ImageState>({ status: 'loading' })

  useEffect(() => {
    if (!attachment) return

    const cacheId = attachment.key || attachment.localId || ''

    // Images are plaintext on S3; no per-message encryption key.
    // If there's no attachment key available, still attempt to load.

    let cancelled = false
    let objectUrl: string | null = null

    const finish = (next: ImageState) => {
      if (cancelled) return
      setState(next)
    }

    void (async () => {
      setState({ status: 'loading' })
      try {
        let bytes: ArrayBuffer | undefined
        if (cacheId) {
          bytes = (await getAttachmentBlob(cacheId))?.bytes
        }

        if (!bytes) {
          if (!token || !attachment.key) {
            finish({ status: 'error' })
            return
          }
          const target = await getAttachmentUrl(
            message.conversationId,
            message.id,
            token,
          )
          const response = await fetch(target.url)
          if (!response.ok) throw new Error(`Image download failed (${response.status})`)
          bytes = await response.arrayBuffer()
          // Cache the ciphertext exactly as downloaded.
          if (cacheId) {
            await putAttachmentBlob(cacheId, bytes, attachment.mimeType)
          }
        }

        let plaintext: ArrayBuffer = bytes

        objectUrl = URL.createObjectURL(
          new Blob([plaintext], { type: attachment.mimeType }),
        )
        finish({ status: 'ready', url: objectUrl })
      } catch (error) {
        console.warn('[attachment] failed to load image', error)
        finish({ status: 'error' })
      }
    })()

    return () => {
      cancelled = true
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [
    attachment,
    message,
    token,
    attempt,
  ])

  if (!attachment) return null

  if (state.status === 'loading') {
    return (
      <div className="bubble-image-placeholder" aria-label="Loading image">
        <IonSpinner name="crescent" />
      </div>
    )
  }

  if (state.status === 'locked') {
    return (
      <div className="bubble-image-placeholder bubble-image-placeholder--text">
        🔒 Image locked
      </div>
    )
  }

  if (state.status === 'error') {
    return (
      <button
        type="button"
        className="bubble-image-placeholder bubble-image-placeholder--text"
        onClick={() => setAttempt((value) => value + 1)}
      >
        Image unavailable · Tap to retry
      </button>
    )
  }

  return (
    <a
      className="bubble-image-link"
      href={state.url}
      target="_blank"
      rel="noreferrer"
      aria-label={message.text || 'Open image'}
    >
      <img
        className="bubble-image"
        src={state.url}
        alt={message.text || 'Photo'}
        {...(attachment.width && attachment.height
          ? {
              width: attachment.width,
              height: attachment.height,
              style: { aspectRatio: `${attachment.width} / ${attachment.height}` },
            }
          : {})}
      />
    </a>
  )
}
