import type { PublicUser } from './types'

const PREFIX = 'ionic-messenger'

export function loadJSON<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback

  try {
    const raw = window.localStorage.getItem(`${PREFIX}/${key}`)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

export function saveJSON(key: string, value: unknown) {
  if (typeof window === 'undefined') return

  try {
    window.localStorage.setItem(`${PREFIX}/${key}`, JSON.stringify(value))
  } catch {
    // Storage can be unavailable (private mode, quota). The app still works in memory.
  }
}

export function removeJSON(key: string) {
  if (typeof window === 'undefined') return

  try {
    window.localStorage.removeItem(`${PREFIX}/${key}`)
  } catch {
    // Ignore storage errors.
  }
}

export function loadToken(): string | null {
  return loadJSON<string | null>('token', null)
}

export function saveToken(token: string) {
  saveJSON('token', token)
}

export function clearToken() {
  removeJSON('token')
}

export function loadSessionUser(): PublicUser | null {
  return loadJSON<PublicUser | null>('sessionUser', null)
}

export function saveSessionUser(user: PublicUser) {
  saveJSON('sessionUser', user)
}

export function clearSessionUser() {
  removeJSON('sessionUser')
}

export function clearSession() {
  clearToken()
  clearSessionUser()
  removeJSON('session')
  removeJSON('users')
  removeJSON('chat')
}
