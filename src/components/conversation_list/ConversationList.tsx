import { useMemo, useState } from 'react'
import {
  IonBadge,
  IonButton,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonSearchbar,
  IonSpinner,
} from '@ionic/react'
import { addOutline } from 'ionicons/icons'
import { Avatar } from '../avatar/Avatar'
import { formatConversationTime } from '../../utils/format'
import { selectConversationsStatus } from '../../store/slice/chatSlice'
import { useAppSelector } from '../../store/hooks'
import type { Conversation } from '../../store/types'
import './conversation-list.css'

interface ConversationListProps {
  conversations: Conversation[]
  activeId: string | null
  onSelect: (conversationId: string) => void
  onNewConversation: () => void
}

export function ConversationList({
  conversations,
  activeId,
  onSelect,
  onNewConversation,
}: ConversationListProps) {
  const [query, setQuery] = useState('')
  const conversationsStatus = useAppSelector(selectConversationsStatus)

  const filtered = useMemo(() => {
    const search = query.trim().toLowerCase()
    if (!search) return conversations

    return conversations.filter((conversation) =>
      conversation.title.toLowerCase().includes(search),
    )
  }, [conversations, query])

  const totalUnread = conversations.reduce(
    (total, conversation) => total + conversation.unread,
    0,
  )

  return (
    <aside className="conversation-pane" aria-label="Conversations">
      <div className="pane-heading">
        <div>
          <span className="pane-eyebrow">Inbox</span>
          <h2>Chats</h2>
        </div>
        <div className="pane-actions">
          {totalUnread > 0 && (
            <span className="pane-count" aria-label={`${totalUnread} unread messages`}>
              {totalUnread}
            </span>
          )}
          <IonButton
            fill="clear"
            className="new-conversation-button"
            aria-label="Start a new conversation"
            onClick={onNewConversation}
          >
            <IonIcon slot="icon-only" icon={addOutline} />
          </IonButton>
        </div>
      </div>

      <IonSearchbar
        className="chats-search"
        value={query}
        debounce={0}
        placeholder="Search conversations"
        aria-label="Search conversations"
        onIonInput={(event) => setQuery(event.detail.value ?? '')}
      />

      <div className="conversation-scroll">
        {conversationsStatus === 'loading' && conversations.length === 0 ? (
          <div className="list-loading" aria-label="Loading conversations">
            <IonSpinner name="crescent" />
            <span>Loading conversations…</span>
          </div>
        ) : filtered.length === 0 ? (
          <p className="list-empty">
            {query.trim()
              ? `No conversations match “${query.trim()}”.`
              : 'No conversations yet. Use + to start one with a registered user.'}
          </p>
        ) : (
          <IonList className="conversation-list" lines="none">
            {filtered.map((conversation) => (
              <IonItem
                key={conversation.id}
                button
                detail={false}
                className={
                  conversation.id === activeId
                    ? 'conversation-item is-active'
                    : 'conversation-item'
                }
                onClick={() => onSelect(conversation.id)}
              >
                <Avatar slot="start" name={conversation.title} />
                <IonLabel className="conversation-label">
                  <div className="conversation-top">
                    <span className="conversation-name">{conversation.title}</span>
                    {conversation.lastMessage && (
                      <span className="conversation-time">
                        {formatConversationTime(conversation.updatedAt)}
                      </span>
                    )}
                  </div>
                  <div className="conversation-bottom">
                    <span className="conversation-preview">
                      {conversation.lastMessage || 'Say hello 👋'}
                    </span>
                    {conversation.unread > 0 && (
                      <IonBadge className="unread-badge">{conversation.unread}</IonBadge>
                    )}
                  </div>
                </IonLabel>
              </IonItem>
            ))}
          </IonList>
        )}
      </div>
    </aside>
  )
}
