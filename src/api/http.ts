import { buildApiUrl } from './config'

export class ApiError extends Error {
  readonly status: number
  readonly body: unknown

  constructor(message: string, status: number, body: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.body = body
  }
}

function messageFromBody(body: unknown, status: number): string {
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>
    if (typeof record.message === 'string' && record.message) return record.message
    if (Array.isArray(record.errors) && record.errors.length > 0) {
      return record.errors.map(String).join(', ')
    }
  }
  return `Request failed with status ${status}`
}

export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
  token?: string | null,
): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }

  const response = await fetch(buildApiUrl(path), {
    ...init,
    headers,
  })

  if (response.status === 204 || response.status === 205) {
    return undefined as T
  }

  const contentType = response.headers.get('content-type') ?? ''
  const isJson = contentType.includes('application/json')
  const body = isJson
    ? await response.json().catch(() => null)
    : await response.text().catch(() => null)

  if (!response.ok) {
    throw new ApiError(messageFromBody(body, response.status), response.status, body)
  }

  // Every API route answers with JSON. Anything else means a proxy/static host
  // swallowed the request (common when the API is not running). Fail here with
  // an actionable message instead of letting callers fail later with
  // `(intermediate value).map is not a function` or similar shape errors.
  if (!isJson) {
    throw new ApiError(
      `The API returned a non-JSON response for ${path}. Check that the API server is running and that VITE_API_BASE_URL (or the dev/preview proxy) points to it.`,
      response.status,
      typeof body === 'string' ? body.slice(0, 200) : body,
    )
  }

  if (body === null) {
    throw new ApiError(
      `The API returned an empty or invalid JSON response for ${path}.`,
      response.status,
      body,
    )
  }

  return body as T
}
