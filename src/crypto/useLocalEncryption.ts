import { useCallback, useEffect, useState } from 'react'
import { clearLocalDb } from '../sync/localDb'
import {
  getLocalEncryptionState,
  lockLocalEncryption,
  setupLocalEncryption,
  unlockLocalEncryption,
} from './localEncryption'

export interface LocalEncryptionHookState {
  configured: boolean
  unlocked: boolean
  loading: boolean
}

const INITIAL_STATE: LocalEncryptionHookState = {
  configured: false,
  unlocked: false,
  loading: true,
}

/**
 * React binding for the local-at-rest encryption config. The data key itself
 * never enters React state: this hook only tracks whether a passcode exists and
 * whether the in-memory key is currently unlocked.
 */
export function useLocalEncryption() {
  const [state, setState] = useState<LocalEncryptionHookState>(INITIAL_STATE)

  const refresh = useCallback(async () => {
    const next = await getLocalEncryptionState()
    setState({ ...next, loading: false })
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const setup = useCallback(
    async (passcode: string) => {
      await setupLocalEncryption(passcode)
      await refresh()
    },
    [refresh],
  )

  const unlock = useCallback(
    async (passcode: string) => {
      await unlockLocalEncryption(passcode)
      await refresh()
    },
    [refresh],
  )

  const lock = useCallback(() => {
    lockLocalEncryption()
    setState((current) => ({ ...current, unlocked: false, loading: false }))
  }, [])

  /**
   * Forget the passcode and drop locally stored data. Messages are E2EE on the
   * server, so the next sync can rebuild the local database.
   */
  const resetLocalData = useCallback(async () => {
    await clearLocalDb()
    await refresh()
  }, [refresh])

  return { ...state, setup, unlock, lock, resetLocalData, refresh }
}

export type LocalEncryptionControls = ReturnType<typeof useLocalEncryption>
