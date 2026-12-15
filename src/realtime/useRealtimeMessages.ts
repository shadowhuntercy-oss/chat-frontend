import Pusher from 'pusher-js'
import { useEffect, useRef } from 'react'
import { PUSHER_CLUSTER, PUSHER_KEY } from '../api/config'
import type {
  RealtimeCallPayload,
  RealtimeConversationPayload,
  RealtimeMessagePayload,
} from '../api/types'
import {
  saveIncomingMessage,
  saveRemoteConversation,
} from '../sync/localDb'

const MESSAGE_EVENT = 'private-message'
const CONVERSATION_EVENT = 'private-conversation'
const CALL_EVENT = 'private-call'

export type CallSignalHandler = (payload: RealtimeCallPayload) => void
const callHandlers = new Set<CallSignalHandler>()

export function subscribeToCallSignals(handler: CallSignalHandler): () => void {
  callHandlers.add(handler)
  return () => {
    callHandlers.delete(handler)
  }
}

function emitCallSignal(payload: RealtimeCallPayload) {
  for (const handler of callHandlers) handler(payload)
}

let client: Pusher | null = null
let warnedAboutMissingConfig = false

function getClient(): Pusher {
  if (!client) {
    client = new Pusher(PUSHER_KEY, {
      cluster: PUSHER_CLUSTER,
      forceTLS: true,
    })
  }
  return client
}

/**
 * Realtime events are written to Dexie (not Redux) so the same live queries
 * that render locally stored data also pick up messages arriving while the page is open.
 */
export function useRealtimeMessages(
  userId: string | null,
  activeConversationId: string | null,
  token: string | null,
) {
  const activeIdRef = useRef(activeConversationId)
  const tokenRef = useRef(token)

  useEffect(() => {
    activeIdRef.current = activeConversationId
  }, [activeConversationId])

  useEffect(() => {
    tokenRef.current = token
  }, [token])

  useEffect(() => {
    if (!userId) return
    if (!PUSHER_KEY || !PUSHER_CLUSTER) {
      if (!warnedAboutMissingConfig) {
        warnedAboutMissingConfig = true
        console.warn(
          '[realtime] Pusher is not configured; live updates are disabled. ' +
            'Set VITE_PUSHER_KEY and VITE_PUSHER_CLUSTER.',
        )
      }
      return
    }

    const pusher = getClient()
    const channel = pusher.subscribe(userId)
    const messageHandler = (payload: RealtimeMessagePayload) => {
      void saveIncomingMessage(
        payload,
        userId,
        activeIdRef.current,
        tokenRef.current,
      ).catch((error) =>
        console.warn('[realtime] failed to store message', error),
      )
    }
    const conversationHandler = (payload: RealtimeConversationPayload) => {
      // Ignore anything that is not explicitly for this user. The server only
      // publishes to participants, so this is a defensive guard.
      if (!payload.participants.includes(userId)) return
      void saveRemoteConversation(
        payload,
        userId,
        activeIdRef.current,
      ).catch((error) =>
        console.warn('[realtime] failed to store conversation', error),
      )
    }

    const callHandler = (payload: RealtimeCallPayload) => {
      emitCallSignal(payload)
    }

    channel.bind(MESSAGE_EVENT, messageHandler)
    channel.bind(CONVERSATION_EVENT, conversationHandler)
    channel.bind(CALL_EVENT, callHandler)
    return () => {
      channel.unbind(MESSAGE_EVENT, messageHandler)
      channel.unbind(CONVERSATION_EVENT, conversationHandler)
      channel.unbind(CALL_EVENT, callHandler)
      pusher.unsubscribe(userId)
    }
  }, [userId])
}
