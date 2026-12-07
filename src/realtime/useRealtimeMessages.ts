import Pusher from 'pusher-js'
import { useEffect } from 'react'
import { PUSHER_CLUSTER, PUSHER_KEY } from '../api/config'
import type {
  RealtimeConversationPayload,
  RealtimeMessagePayload,
} from '../api/types'
import {
  receiveRemoteConversation,
  receiveRemoteMessage,
} from '../store/slice/chatSlice'
import { useAppDispatch } from '../store/hooks'

const MESSAGE_EVENT = 'private-message'
const CONVERSATION_EVENT = 'private-conversation'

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

export function useRealtimeMessages(userId: string | null) {
  const dispatch = useAppDispatch()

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
      dispatch(receiveRemoteMessage(payload))
    }
    const conversationHandler = (payload: RealtimeConversationPayload) => {
      // Ignore anything that is not explicitly for this user. The server only
      // publishes to participants, so this is a defensive guard.
      if (!payload.participants.includes(userId)) return
      dispatch(receiveRemoteConversation(payload))
    }

    channel.bind(MESSAGE_EVENT, messageHandler)
    channel.bind(CONVERSATION_EVENT, conversationHandler)
    return () => {
      channel.unbind(MESSAGE_EVENT, messageHandler)
      channel.unbind(CONVERSATION_EVENT, conversationHandler)
      pusher.unsubscribe(userId)
    }
  }, [userId, dispatch])
}
