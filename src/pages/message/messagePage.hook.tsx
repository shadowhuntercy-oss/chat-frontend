import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import Dexie from 'dexie'
import { useLiveQuery } from 'dexie-react-hooks'
import { useRealtimeMessages } from '../../realtime/useRealtimeMessages'
import {
  clearRegisteredName,
  logout,
  selectAuthToken,
  selectCurrentUser,
  selectLastRegisteredName,
} from '../../store/slice/authSlice'
import {
  clearChatError,
  loadUsers,
  markConversationRead,
  resetChat,
  selectActiveConversationId,
  selectChatError,
  selectConversation,
  sendMessage,
  sendImage,
} from '../../store/slice/chatSlice'
import { useAppDispatch, useAppSelector } from '../../store/hooks'
import { getExistingPushSubscription, subscribeToWebPush } from '../../push/webPush'
import { subscribePush } from '../../api/push'
import { useLocalEncryption } from '../../crypto/useLocalEncryption'
import type { LinkPreview } from '../../api/types'
import { db } from '../../db/db'
import {
  clearLocalDb,
  decodeConversations,
  decodeMessages,
} from '../../sync/localDb'
import { useChatSync } from '../../sync/useChatSync'
import { useVideoCall } from '../../call/useVideoCall'
import type { Conversation, Message } from '../../store/types'
import './messages.css'

const MESSAGE_PAGE_SIZE = 50

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = atob(base64)
  const outputArray = new Uint8Array(rawData.length)
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i)
  }
  return outputArray
}

export const useMessagePage = () => {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()

  const currentUser = useAppSelector(selectCurrentUser)
  const token = useAppSelector(selectAuthToken)
  const activeId = useAppSelector(selectActiveConversationId)
  const chatError = useAppSelector(selectChatError)
  const registeredName = useAppSelector(selectLastRegisteredName)

  const [welcomeOpen, setWelcomeOpen] = useState(Boolean(registeredName))
  const [welcomeName] = useState(registeredName ?? '')
  const [newConversationOpen, setNewConversationOpen] = useState(false)
  const [notificationSettingsOpen, setNotificationSettingsOpen] = useState(false)
  const [notificationPermission, setNotificationPermission] =
    useState<NotificationPermission | 'unsupported'>('unsupported')
  const [hasPushSubscription, setHasPushSubscription] = useState(false)
  const [messageLimit, setMessageLimit] = useState(MESSAGE_PAGE_SIZE)

  const currentUserId = currentUser?.id ?? ''
  const localEncryption = useLocalEncryption()
  const localEncryptionReady =
    !localEncryption.loading &&
    (!localEncryption.configured || localEncryption.unlocked)

  // Conversations and messages come from IndexedDB. Live queries keep the UI in
  // sync with the service worker, realtime events, and background sync. Rows
  // written after protection was enabled are decrypted here; older plaintext
  // rows pass through unchanged.
  const conversations = useLiveQuery(
    () =>
      currentUserId
        ? db.conversations
            .orderBy('updatedAt')
            .reverse()
            .toArray()
            .then((rows) =>
              rows.filter((conversation) =>
                conversation.participants.includes(currentUserId),
              ),
            )
            .then(decodeConversations)
        : [],
    [currentUserId, localEncryption.configured, localEncryption.unlocked],
    [] as Conversation[],
  )

  useEffect(() => {
    setMessageLimit(MESSAGE_PAGE_SIZE)
  }, [activeId])

  const messages = useLiveQuery(
    async () => {
      if (!activeId) return []
      // The database is shared by every account used in this browser profile.
      // Only read messages from a conversation the signed-in user belongs to.
      const conversation = await db.conversations.get(activeId)
      if (!conversation?.participants.includes(currentUserId)) return []

      const rows = await db.messages
        .where('[conversationId+timestamp]')
        .between(
          [activeId, Dexie.minKey],
          [activeId, Dexie.maxKey],
        )
        .reverse()
        .limit(messageLimit)
        .toArray()
      return decodeMessages(rows.reverse())
    },
    [
      activeId,
      currentUserId,
      messageLimit,
      localEncryption.configured,
      localEncryption.unlocked,
    ],
    [] as Message[],
  )

  const totalMessages = useLiveQuery(
    async () => {
      if (!activeId) return 0
      const conversation = await db.conversations.get(activeId)
      if (!conversation?.participants.includes(currentUserId)) return 0
      return db.messages.where('conversationId').equals(activeId).count()
    },
    [activeId, currentUserId],
    0,
  )

  const activeConversation = useMemo(
    () => conversations.find((conversation) => conversation.id === activeId),
    [conversations, activeId],
  )

  const { online, syncing, syncError, syncNow } = useChatSync({
    userId: currentUserId,
    token,
    activeConversationId: activeId,
    enabled: localEncryptionReady,
  })

  const videoCall = useVideoCall({
    currentUserId,
    token,
    activeConversationId: activeId,
    activeConversationParticipants: activeConversation?.participants ?? [],
    activeConversationTitle: activeConversation?.title,
  })

  const refreshNotificationState = async () => {
    if (typeof Notification === 'undefined') {
      setNotificationPermission('unsupported')
      setHasPushSubscription(false)
      return
    }
    setNotificationPermission(Notification.permission)
    const sub = await getExistingPushSubscription().catch(() => null)
    setHasPushSubscription(Boolean(sub))
  }

  useRealtimeMessages(currentUser?.id ?? null, activeId, token)

  const conversationsStatus =
    syncing && conversations.length === 0 ? 'loading' : 'idle'
  const messagesStatus = syncing && messages.length === 0 ? 'loading' : 'idle'

  useEffect(() => {
    const conversationId = searchParams.get('conversationId')
    if (!conversationId || !currentUserId) return

    if (activeId !== conversationId) {
      // Push history so device/back returns to the list instead of exiting.
      window.history.pushState({ chat: true }, '')
      dispatch(selectConversation(conversationId))
    }

    const next = new URLSearchParams(searchParams)
    next.delete('conversationId')
    setSearchParams(next, { replace: true })
  }, [searchParams, currentUserId, activeId, dispatch, setSearchParams])

  useEffect(() => {
    void refreshNotificationState()
  }, [currentUserId])

  useEffect(() => {
    if (!currentUserId || !token) return
    if (
      typeof Notification === 'undefined' ||
      !('serviceWorker' in navigator) ||
      !('PushManager' in window)
    ) {
      return
    }

    void (async () => {
      try {
        const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY
        if (!vapidPublicKey) return

        const permission = Notification.permission
        if (permission === 'denied') {
          void refreshNotificationState()
          return
        }

        if (permission === 'granted') {
          const registration = await navigator.serviceWorker.ready
          let sub = await registration.pushManager.getSubscription()
          if (!sub) {
            const appKey = urlBase64ToUint8Array(vapidPublicKey)
              .buffer as ArrayBuffer
            sub = await registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: appKey,
            })
          }
          const json = sub.toJSON()
          if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return
          await subscribePush(
            {
              endpoint: json.endpoint,
              expirationTime: json.expirationTime ?? null,
              keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
            },
            token,
          )
          await refreshNotificationState()
          return
        }

        const sub = await subscribeToWebPush(vapidPublicKey)
        const json = sub.toJSON()
        if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return
        await subscribePush(
          {
            endpoint: json.endpoint,
            expirationTime: json.expirationTime ?? null,
            keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
          },
          token,
        )
        await refreshNotificationState()
      } catch {
        await refreshNotificationState()
      }
    })()
  }, [currentUserId, token])

  const lastMessageAt =
    messages.length > 0 ? messages[messages.length - 1].timestamp : undefined

  useEffect(() => {
    if (!activeId || !lastMessageAt) return
    // The server advances a per-user read watermark atomically and keeps
    // anything newer than this timestamp unread, including a message that
    // arrives while this request is in flight.
    void dispatch(
      markConversationRead({ conversationId: activeId, lastReadAt: lastMessageAt }),
    )
  }, [activeId, lastMessageAt, dispatch])

  useEffect(() => {
    if (!registeredName) return
    dispatch(clearRegisteredName())
  }, [registeredName, dispatch])

  useEffect(() => {
    if (!chatError) return
    const timer = window.setTimeout(() => dispatch(clearChatError()), 4000)
    return () => window.clearTimeout(timer)
  }, [chatError, dispatch])

  const handleSelect = (conversationId: string) => {
    if (activeId !== conversationId) {
      window.history.pushState({ chat: true }, '')
    }
    dispatch(selectConversation(conversationId))
  }

  const handleBack = () => {
    if (window.history.state?.chat) {
      window.history.back()
      return
    }
    dispatch(selectConversation(null))
  }

  useEffect(() => {
    const onPopState = () => {
      if (!window.history.state?.chat) {
        dispatch(selectConversation(null))
      }
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [dispatch])

  const handleNewConversation = () => {
    void dispatch(loadUsers())
    setNewConversationOpen(true)
  }

  const handleSend = async (text: string, linkPreview?: LinkPreview) => {
    if (!activeConversation) return
    await dispatch(
      sendMessage({ conversationId: activeConversation.id, text, linkPreview }),
    ).unwrap()
  }

  const handleSendImage = async (file: File, caption?: string) => {
    if (!activeConversation) return
    await dispatch(
      sendImage({
        conversationId: activeConversation.id,
        file,
        caption,
      }),
    ).unwrap()
  }

  const handleEnableNotifications = async () => {
    try {
      const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY
      if (!vapidPublicKey) {
        alert('VAPID public key is not configured (VITE_VAPID_PUBLIC_KEY).')
        return
      }
      if (!token) {
        alert('You must be logged in to enable notifications.')
        return
      }
      const sub = await subscribeToWebPush(vapidPublicKey)
      const json = sub.toJSON()
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        throw new Error('Invalid push subscription keys.')
      }
      await subscribePush(
        {
          endpoint: json.endpoint,
          expirationTime: json.expirationTime ?? null,
          keys: { p256dh: json.keys.p256dh, auth: json.keys.auth },
        },
        token,
      )
      await refreshNotificationState()
      alert('Notifications enabled.')
    } catch (e: any) {
      await refreshNotificationState()
      alert(e?.message || 'Failed to enable notifications.')
    }
  }

  const handleLoadOlder = () => {
    setMessageLimit((limit) => limit + MESSAGE_PAGE_SIZE)
  }

  const handleLogout = async () => {
    dispatch(resetChat())
    dispatch(logout())
    // Wait for the local cache (including message rows with link previews) to
    // be cleared before a new login can start its sync.
    try {
      await clearLocalDb()
    } finally {
      navigate('/login', { replace: true })
    }
  }

  return {
    conversationsStatus,
    conversations,
    activeId,
    dispatch,
    activeConversation,
    messages,
    messagesStatus,
    chatError,
    syncError,
    online,
    syncing,
    syncNow,
    currentUserId,
    token,
    localEncryption,
    localEncryptionReady,
    setNewConversationOpen,
    newConversationOpen,
    welcomeOpen,
    setWelcomeOpen,
    welcomeName,
    handleSelect,
    handleBack,
    handleNewConversation,
    handleSend,
    handleSendImage,
    handleLogout,
    handleEnableNotifications,
    notificationSettingsOpen,
    setNotificationSettingsOpen,
    notificationPermission,
    hasPushSubscription,
    refreshNotificationState,
    hasMoreMessages: totalMessages > messages.length,
    handleLoadOlder,
    videoCall,
  }
}
