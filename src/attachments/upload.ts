import { requestAttachmentUpload } from '../api/endpoints'
import { ApiError } from '../api/http'

/**
 * Request a presigned PUT URL and upload the (already encrypted) bytes.
 * Returns the S3 object key to store in the message attachment metadata.
 */
export async function uploadAttachmentBytes(params: {
  conversationId: string
  token: string
  bytes: ArrayBuffer
  mimeType: string
}): Promise<string> {
  const target = await requestAttachmentUpload(
    params.conversationId,
    { mimeType: params.mimeType, size: params.bytes.byteLength },
    params.token,
  )

  const response = await fetch(target.uploadUrl, {
    method: 'PUT',
    headers: target.headers ?? { 'Content-Type': 'application/octet-stream' },
    body: params.bytes,
  })

  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    throw new ApiError(
      `Image upload failed (${response.status}).${detail ? ` ${detail.slice(0, 200)}` : ''}`,
      response.status,
      detail,
    )
  }

  return target.key
}
