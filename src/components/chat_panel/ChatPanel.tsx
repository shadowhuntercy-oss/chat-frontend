import { Fragment, useEffect, useRef, useState } from 'react'
import { IonButton, IonIcon, IonSpinner, IonTextarea } from '@ionic/react'
import {
  arrowBackOutline,
  chatbubblesOutline,
  sendOutline,
} from 'ionicons/icons'
import { Avatar } from '../avatar/Avatar'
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
  loading: boolean
  onBack: () => void
  onSend: (text: string) => Promise<void> | void
}

export function ChatPanel({
  conversation,
  messages,
  currentUserId,
  loading,
  onBack,
  onSend,
}: ChatPanelProps) {
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const scrollRef = useRef<HTMLDivElement>(null)

  const conversationId = conversation?.id

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return
    element.scrollTo({ top: element.scrollHeight, behavior: 'smooth' })
  }, [conversationId, messages.length, loading])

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
      </header>

      <div className="message-scroll" ref={scrollRef}>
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
                  <div className="bubble">
                    <span className="bubble-text">{message.text}</span>
                    <span className="bubble-time">{formatClock(message.timestamp)}</span>
                  </div>
                </div>
              </Fragment>
            )
          })
        )}
      </div>

      <div className="composer">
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
