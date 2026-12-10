import {useEffect, useState} from 'react'
import { useNavigate } from 'react-router-dom'
import { useRealtimeMessages } from '../../realtime/useRealtimeMessages'
import {
  clearRegisteredName,
  logout,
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
import './messages.css'

export const useMessagePage = () => {
    const dispatch = useAppDispatch()
    const navigate = useNavigate()

    const currentUser = useAppSelector(selectCurrentUser)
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

    const currentUserId = currentUser?.id ?? ''

    useRealtimeMessages(currentUser?.id ?? null)

    useEffect(() => {
      if (currentUserId) {
        void dispatch(loadConversations())
      }
    }, [currentUserId, dispatch])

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
      dispatch(selectConversation(conversationId))
      void dispatch(loadMessages(conversationId))
    }

    const handleBack = () => {
      dispatch(selectConversation(null))
    }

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
    }
    
}