/**
 * Helpers for image attachments.
 *
 * Image bytes are uploaded to S3 as plaintext (no client-side encryption of
 * the object). Access is controlled by short-lived presigned URLs issued by
 * the API, which checks conversation membership before issuing them. The
 * message caption may still be E2EE-protected through the normal message
 * envelope; the attachment itself is not separately encrypted.
 *
 * Sensitive data at rest (message text and attachment metadata in Dexie) is
 * protected by the existing local `lenc:v1:` encryption.
 */

/** Largest image we accept from the picker. */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024

/** Largest side we keep before sending, to avoid multi-megapixel uploads. */
const MAX_IMAGE_EDGE = 2048

/** Accept only raster images the browser can decode safely. */
export function isSupportedImageType(type: string): boolean {
  return /^image\/(png|jpeg|jpg|webp|gif|avif)$/i.test(type)
}

function loadImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => {
      URL.revokeObjectURL(url)
      resolve(image)
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('The selected file is not a valid image.'))
    }
    image.src = url
  })
}

export interface PreparedImage {
  /** Plaintext bytes, already downscaled if necessary. */
  bytes: ArrayBuffer
  mimeType: string
  width: number
  height: number
}

/**
 * Read, validate and (for very large photos) downscale an image before it is
 * uploaded to S3 as plaintext. Re-encoding also strips EXIF metadata such as
 * GPS coordinates.
 */
export async function prepareImage(file: File): Promise<PreparedImage> {
  if (!isSupportedImageType(file.type)) {
    throw new Error('Choose a PNG, JPEG, WebP, GIF or AVIF image.')
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    throw new Error('Images must be smaller than 10 MB.')
  }

  const image = await loadImage(file)
  const { naturalWidth: width, naturalHeight: height } = image
  const needsResize =
    width > MAX_IMAGE_EDGE ||
    height > MAX_IMAGE_EDGE ||
    file.size > 4 * 1024 * 1024 ||
    file.type === 'image/jpeg'

  if (!needsResize) {
    return {
      bytes: await file.arrayBuffer(),
      mimeType: file.type,
      width,
      height,
    }
  }

  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(width, height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale))
  canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not process this image.')
  context.drawImage(image, 0, 0, canvas.width, canvas.height)

  // JPEG has no alpha; use PNG for sources that may need transparency.
  const outputType =
    file.type === 'image/png' || file.type === 'image/gif' || file.type === 'image/webp'
      ? 'image/webp'
      : 'image/jpeg'
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => (result ? resolve(result) : reject(new Error('Could not encode this image.'))),
      outputType,
      0.86,
    )
  })

  return {
    bytes: await blob.arrayBuffer(),
    mimeType: outputType,
    width: canvas.width,
    height: canvas.height,
  }
}
