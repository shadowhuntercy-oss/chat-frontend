import { Fragment, useEffect, useRef, useState } from 'react'
import { IonButton, IonIcon, IonSpinner, IonTextarea } from '@ionic/react'
import {
  arrowBackOutline,
  chatbubblesOutline,
  imageOutline,
  sendOutline,
  videocamOutline,
} from 'ionicons/icons'
import { Avatar } from '../avatar/Avatar'
import { MessageImage } from './MessageImage'
import {
  formatClock,
  formatDayLabel,
  isSameDayAs,
} from '../../utils/format'
import type { Conversation, Message } from '../../store/types'
import './chat-panel.css'

interface ChatPanelProps {
  conversation?: Conversation
  messages: Message[]
  currentUserId: string
  token: string | null
  loading: boolean
  hasMoreMessages: boolean
  onLoadOlder: () => void
  onBack: () => void
  onSend: (text: string) => Promise<void> | void
  onSendImage: (file: File, caption?: string) => Promise<void> | void
  onStartCall?: () => void
  callActive?: boolean
}

export function ChatPanel({
  conversation,
  messages,
  currentUserId,
  token,
  loading,
  hasMoreMessages,
  onLoadOlder,
  onBack,
  onSend,
  onSendImage,
  onStartCall,
  callActive,
}: ChatPanelProps) {
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const lastMessageIdRef = useRef<string | undefined>(undefined)
  const conversationIdRef = useRef<string | undefined>(undefined)
  const preserveScrollRef = useRef(false)
  const previousScrollHeightRef = useRef(0)

  const conversationId = conversation?.id

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return

    if (conversationIdRef.current !== conversationId) {
      conversationIdRef.current = conversationId
      lastMessageIdRef.current = messages[messages.length - 1]?.id
      element.scrollTo({ top: element.scrollHeight })
      return
    }

    if (preserveScrollRef.current) {
      preserveScrollRef.current = false
      const delta = element.scrollHeight - previousScrollHeightRef.current
      if (delta > 0) element.scrollTop += delta
      return
    }

    const lastMessageId = messages[messages.length - 1]?.id
    if (lastMessageId !== lastMessageIdRef.current) {
      lastMessageIdRef.current = lastMessageId
      element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' })
    }
  }, [conversationId, messages, loading])

  const handleLoadOlder = () => {
    const element = scrollRef.current
    if (element) {
      preserveScrollRef.current = true
      previousScrollHeightRef.current = element.scrollHeight
    }
    onLoadOlder()
  }

  if (!conversation) {
    return (
      <section className="chat-pane chat-pane--empty" aria-label="No conversation selected">
        <div className="empty-state">
          <div className="empty-state__icon" aria-hidden="true">
            <IonIcon icon={chatbubblesOutline} />
          </div>
          <h2>Select a conversation</h2>
          <p>Choose a chat from the list and your messages will appear here.</p>
        </div>
      </section>
    )
  }

  const title = conversation.title
  const firstName = title.split(' ')[0] || title

  const handleSend = async () => {
    const text = draft.trim()
    if (!text || sending) return

    setSending(true)
    try {
      await onSend(text)
      setDraft('')
    } catch {
      // The error is surfaced as a toast by the messages page.
    } finally {
      setSending(false)
    }
  }

  const handleImageSelected = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0]
    // Reset immediately so picking the same file twice fires `change` again.
    event.target.value = ''
    if (!file || sending) return

    setSending(true)
    try {
      await onSendImage(file, draft.trim())
      setDraft('')
    } catch {
      // The error is surfaced as a toast by the messages page.
    } finally {
      setSending(false)
    }
  }

  const handleKeyDown = (event: React.KeyboardEvent<HTMLIonTextareaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void handleSend()
    }
  }

  return (
    <section className="chat-pane" aria-label={`Conversation with ${title}`}>
      <header className="chat-header">
        <IonButton
          fill="clear"
          className="chat-back"
          aria-label="Back to conversations"
          onClick={onBack}
        >
          <IonIcon slot="icon-only" icon={arrowBackOutline} />
        </IonButton>

        <Avatar name={title} size={42} />

        <div className="chat-heading">
          <h2>{title}</h2>
          <span className="chat-status">{conversation.channelId}</span>
        </div>

        {onStartCall && (
          <IonButton
            fill="clear"
            className="chat-call-button"
            aria-label="Start video call"
            onClick={onStartCall}
            disabled={callActive}
          >
            <IonIcon slot="icon-only" icon={videocamOutline} />
          </IonButton>
        )}
      </header>

      <div className="message-scroll" ref={scrollRef}>
        {hasMoreMessages && (
          <div className="message-history">
            <IonButton
              size="small"
              fill="clear"
              className="load-older"
              onClick={handleLoadOlder}
            >
              Load older messages
            </IonButton>
          </div>
        )}
        {loading && messages.length === 0 ? (
          <div className="messages-loading">
            <IonSpinner name="crescent" />
            <span>Loading messages…</span>
          </div>
        ) : (
          messages.map((message, index) => {
            const previous = messages[index - 1]
            const showDay =
              !previous || !isSameDayAs(previous.timestamp, message.timestamp)
            const mine = message.senderId === currentUserId

            return (
              <Fragment key={message.id}>
                {showDay && (
                  <div className="day-divider">
                    <span>{formatDayLabel(message.timestamp)}</span>
                  </div>
                )}
                <div
                  className={
                    mine ? 'message-row message-row--mine' : 'message-row message-row--theirs'
                  }
                >
                  {!mine && <Avatar name={message.senderName} size={30} />}
                  <div
                    className={
                      message.status
                        ? `bubble bubble--${message.status}`
                        : message.attachment
                          ? 'bubble bubble--image'
                          : 'bubble'
                    }
                  >
                    {message.attachment && (
                      <MessageImage message={message} token={token} />
                    )}
                    {message.text && (
                      <span className="bubble-text">{message.text}</span>
                    )}
                    <span className="bubble-time">
                      {formatClock(message.timestamp)}
                      {message.status === 'pending' && ' · sending…'}
                      {message.status === 'failed' && ' · not sent'}
                    </span>
                  </div>
                </div>
              </Fragment>
            )
          })
        )}
      </div>

      <div className="composer">
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
          className="composer-file-input"
          aria-label="Choose an image"
          onChange={(event) => void handleImageSelected(event)}
        />
        <IonButton
          fill="clear"
          className="attach-button"
          aria-label="Send an image"
          disabled={sending}
          onClick={() => fileInputRef.current?.click()}
        >
          <IonIcon slot="icon-only" icon={imageOutline} />
        </IonButton>
        <IonTextarea
          className="composer-input"
          value={draft}
          rows={1}
          autoGrow
          maxlength={1000}
          placeholder={`Message ${firstName}…`}
          aria-label={`Message ${title}`}
          onIonInput={(event) => setDraft(event.detail.value ?? '')}
          onKeyDown={handleKeyDown}
        />
        <IonButton
          className="send-button"
          aria-label="Send message"
          disabled={draft.trim().length === 0 || sending}
          onClick={() => void handleSend()}
        >
          {sending ? (
            <IonSpinner name="crescent" />
          ) : (
            <IonIcon slot="icon-only" icon={sendOutline} />
          )}
        </IonButton>
      </div>
    </section>
  )
}
