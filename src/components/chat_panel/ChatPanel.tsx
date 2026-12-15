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
import { fetchLinkPreview } from '../../api/endpoints'
import type { LinkPreview } from '../../api/types'
import {
  formatClock,
  formatDayLabel,
  isSameDayAs,
} from '../../utils/format'
import { extractFirstUrl } from '../../utils/links'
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
  onSend: (text: string, linkPreview?: LinkPreview) => Promise<void> | void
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
  const [draftPreview, setDraftPreview] = useState<{
    url: string
    preview: LinkPreview
  } | null>(null)
  const previewUrlRef = useRef<string | undefined>(undefined)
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

  // Look up link metadata while the user types so the preview is ready when
  // the message is sent. Failures are silent: the message still sends, and a
  // plain link remains visible in the text.
  useEffect(() => {
    const url = extractFirstUrl(draft)
    if (url !== previewUrlRef.current) {
      previewUrlRef.current = url
      setDraftPreview(null)
    }
    if (!url || !token || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return
    }

    let active = true
    const timer = window.setTimeout(() => {
      void fetchLinkPreview(url, token)
        .then((preview) => {
          if (active) setDraftPreview({ url, preview })
        })
        .catch(() => undefined)
    }, 400)

    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [draft, token])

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
      const url = extractFirstUrl(text)
      let linkPreview =
        draftPreview && draftPreview.url === url ? draftPreview.preview : undefined
      // The debounced lookup may still be in flight when the user hits send.
      if (!linkPreview && url && token) {
        linkPreview = await fetchLinkPreview(url, token).catch(() => undefined)
      }

      await onSend(text, linkPreview)
      setDraft('')
      setDraftPreview(null)
      previewUrlRef.current = undefined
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
                    {message.linkPreview && (
                      <a
                        className="message-link-card"
                        href={message.linkPreview.url}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {message.linkPreview.image && (
                          <img
                            className="message-link-card__image"
                            src={message.linkPreview.image}
                            alt=""
                            loading="lazy"
                          />
                        )}
                        <span className="message-link-card__body">
                          <strong className="message-link-card__title">
                            {message.linkPreview.title ||
                              message.linkPreview.siteName ||
                              new URL(message.linkPreview.url).hostname}
                          </strong>
                          {message.linkPreview.description && (
                            <span className="message-link-card__description">
                              {message.linkPreview.description}
                            </span>
                          )}
                          <span className="message-link-card__url">
                            {message.linkPreview.siteName ||
                              new URL(message.linkPreview.url).hostname}
                          </span>
                        </span>
                      </a>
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
        <div className="composer-input-wrap">
          {draftPreview && (
            <div className="composer-link-preview">
              {draftPreview.preview.image && (
                <img
                  className="composer-link-preview__image"
                  src={draftPreview.preview.image}
                  alt=""
                />
              )}
              <span className="composer-link-preview__text">
                <strong>
                  {draftPreview.preview.title ||
                    draftPreview.preview.siteName ||
                    new URL(draftPreview.url).hostname}
                </strong>
                <span>
                  {draftPreview.preview.description || draftPreview.url}
                </span>
              </span>
            </div>
          )}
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
        </div>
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
