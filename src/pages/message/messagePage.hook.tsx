import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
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
  loadConversations,
  loadMessages,
  loadUsers,
  markConversationRead,
  resetChat,
  selectActiveConversation,
  selectActiveConversationId,
  selectChatError,
  selectConversations,
  selectConversationsStatus,
  selectMessages,
  selectMessagesLoaded,
  selectMessagesStatus,
  selectConversation,
  sendMessage,
} from '../../store/slice/chatSlice'
import { useAppDispatch, useAppSelector } from '../../store/hooks'
import { getExistingPushSubscription, subscribeToWebPush } from '../../push/webPush'
import { subscribePush } from '../../api/push'
import './messages.css'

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
    const conversations = useAppSelector(selectConversations)
    const activeId = useAppSelector(selectActiveConversationId)
    const activeConversation = useAppSelector(selectActiveConversation)
    const messages = useAppSelector(selectMessages)
    const messagesLoaded = useAppSelector(selectMessagesLoaded)
    const conversationsStatus = useAppSelector(selectConversationsStatus)
    const messagesStatus = useAppSelector(selectMessagesStatus)
    const chatError = useAppSelector(selectChatError)
    const registeredName = useAppSelector(selectLastRegisteredName)

    const [welcomeOpen, setWelcomeOpen] = useState(Boolean(registeredName))
    const [welcomeName] = useState(registeredName ?? '')
    const [newConversationOpen, setNewConversationOpen] = useState(false)
    const [notificationSettingsOpen, setNotificationSettingsOpen] = useState(false)
    const [notificationPermission, setNotificationPermission] = useState<NotificationPermission | 'unsupported'>('unsupported')
    const [hasPushSubscription, setHasPushSubscription] = useState(false)

    const currentUserId = currentUser?.id ?? ''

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

    useRealtimeMessages(currentUser?.id ?? null)

    useEffect(() => {
      if (currentUserId) {
        void dispatch(loadConversations())
      }
    }, [currentUserId, dispatch])

    useEffect(() => {
      const conversationId = searchParams.get('conversationId')
      if (!conversationId || !currentUserId) return
      if (activeId === conversationId && messagesLoaded) {
        const next = new URLSearchParams(searchParams)
        next.delete('conversationId')
        setSearchParams(next, { replace: true })
        return
      }
      // Push history so device/back returns to list instead of exiting
      window.history.pushState({ chat: true }, '')
      dispatch(selectConversation(conversationId))
      void dispatch(loadMessages(conversationId))
      const next = new URLSearchParams(searchParams)
      next.delete('conversationId')
      setSearchParams(next, { replace: true })
    }, [searchParams, currentUserId, activeId, messagesLoaded, dispatch, setSearchParams])

    useEffect(() => {
      void refreshNotificationState()
    }, [currentUserId])

    useEffect(() => {
      if (!currentUserId || !token) return
      if (typeof Notification === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) return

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
              const appKey = urlBase64ToUint8Array(vapidPublicKey).buffer as ArrayBuffer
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
              token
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
            token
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
      if (!activeId || !messagesLoaded) return
      // The server advances a per-user read watermark atomically and keeps
      // anything newer than this timestamp unread, including a message that
      // arrives while this request is in flight.
      void dispatch(
        markConversationRead({ conversationId: activeId, lastReadAt: lastMessageAt }),
      )
    }, [activeId, messagesLoaded, lastMessageAt, dispatch])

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
      void dispatch(loadMessages(conversationId))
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

    const handleSend = async (text: string) => {
      if (!activeConversation) return
      await dispatch(
        sendMessage({ conversationId: activeConversation.id, text }),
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
          token
        )
        await refreshNotificationState()
        alert('Notifications enabled.')
      } catch (e: any) {
        await refreshNotificationState()
        alert(e?.message || 'Failed to enable notifications.')
      }
    }

    const handleLogout = () => {
      dispatch(resetChat())
      dispatch(logout())
      navigate('/login', { replace: true })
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
      currentUserId,
      setNewConversationOpen,
      newConversationOpen,
      welcomeOpen,
      setWelcomeOpen,
      welcomeName,
      handleSelect,
      handleBack,
      handleNewConversation,
      handleSend,
      handleLogout,
      handleEnableNotifications,
      notificationSettingsOpen,
      setNotificationSettingsOpen,
      notificationPermission,
      hasPushSubscription,
      refreshNotificationState,
    }
    
}