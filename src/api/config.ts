export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/$/, '') || ''

export const PUSHER_KEY = import.meta.env.VITE_PUSHER_KEY?.trim() || ''
export const PUSHER_CLUSTER = import.meta.env.VITE_PUSHER_CLUSTER?.trim() || ''

export function buildApiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`
  if (!API_BASE_URL) return normalized
  return `${API_BASE_URL}${normalized}`
}

export function requirePusherConfig(): { key: string; cluster: string } {
  if (!PUSHER_KEY || !PUSHER_CLUSTER) {
    throw new Error(
      'Pusher is not configured. Set VITE_PUSHER_KEY and VITE_PUSHER_CLUSTER in .env.dev.',
    )
  }
  return { key: PUSHER_KEY, cluster: PUSHER_CLUSTER }
}
