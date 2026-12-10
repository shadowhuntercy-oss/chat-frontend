import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonPage,
  IonTitle,
  IonToast,
  IonToolbar,
} from '@ionic/react'
import { logOutOutline, notificationsOutline, refreshOutline } from 'ionicons/icons'
import { ChatPanel } from '../../components/chat_panel/ChatPanel'
import { ConversationList } from '../../components/conversation_list/ConversationList'
import { NewConversationSheet } from '../../components/new_conversation_sheet/NewConversationSheet'
import {
  clearAuthError,
} from '../../store/slice/authSlice'
import {
  clearChatError,
  loadConversations,
} from '../../store/slice/chatSlice'
import './messages.css'
import { useMessagePage } from './messagePage.hook'

export function MessagesPage() {
  const {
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
  } = useMessagePage()
  return (
    <IonPage>
      <IonHeader className="app-header">
        <IonToolbar>
          <IonTitle>Messages</IonTitle>
          <IonButtons slot="end">
            <IonButton
              fill="clear"
              className="refresh-button"
              aria-label="Enable notifications"
              onClick={() => void handleEnableNotifications()}
            >
              <IonIcon slot="icon-only" icon={notificationsOutline} />
            </IonButton>
            <IonButton
              fill="clear"
              className="refresh-button"
              aria-label="Refresh conversations"
              disabled={conversationsStatus === 'loading'}
              onClick={() => void dispatch(loadConversations())}
            >
              <IonIcon slot="icon-only" icon={refreshOutline} />
            </IonButton>
            <IonButton
              fill="clear"
              className="signout-button"
              onClick={handleLogout}
            >
              <IonIcon slot="start" icon={logOutOutline} />
              <span className="signout-label">Sign out</span>
            </IonButton>
          </IonButtons>
        </IonToolbar>
      </IonHeader>

      <IonContent className="messenger-content" scrollY={false}>
        <div
          className={
            activeConversation ? 'messenger messenger--chat-open' : 'messenger'
          }
        >
          <ConversationList
            conversations={conversations}
            activeId={activeId}
            onSelect={handleSelect}
            onNewConversation={handleNewConversation}
          />
          <ChatPanel
            key={activeConversation?.id ?? 'empty'}
            conversation={activeConversation}
            messages={messages}
            currentUserId={currentUserId}
            loading={messagesStatus === 'loading'}
            onBack={handleBack}
            onSend={handleSend}
          />
        </div>
      </IonContent>

      <NewConversationSheet
        isOpen={newConversationOpen}
        onDismiss={() => setNewConversationOpen(false)}
      />

      <IonToast
        isOpen={Boolean(chatError)}
        onDidDismiss={() => {
          dispatch(clearChatError())
          dispatch(clearAuthError())
        }}
        duration={4000}
        position="top"
        color="danger"
        message={chatError ?? ''}
      />
      <IonToast
        isOpen={welcomeOpen}
        onDidDismiss={() => setWelcomeOpen(false)}
        duration={2800}
        position="top"
        color="success"
        message={`Welcome, ${welcomeName || 'friend'}! Your account is ready.`}
      />
    </IonPage>
  )
}
