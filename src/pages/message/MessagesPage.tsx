import { useState } from 'react'
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonModal,
  IonPage,
  IonTitle,
  IonToast,
  IonToolbar,
} from '@ionic/react'
import {
  lockClosedOutline,
  logOutOutline,
  notificationsOutline,
  refreshOutline,
  shieldCheckmarkOutline,
  shieldOutline,
} from 'ionicons/icons'
import { ChatPanel } from '../../components/chat_panel/ChatPanel'
import { ConversationList } from '../../components/conversation_list/ConversationList'
import { LocalEncryptionModal } from '../../components/local_encryption/LocalEncryptionModal'
import { NewConversationSheet } from '../../components/new_conversation_sheet/NewConversationSheet'
import {
  clearAuthError,
} from '../../store/slice/authSlice'
import {
  clearChatError,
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
    hasMoreMessages,
    handleLoadOlder,
  } = useMessagePage()

  const [localEncryptionOpen, setLocalEncryptionOpen] = useState(false)
  const mustUnlockLocalData =
    localEncryption.configured && !localEncryption.unlocked
  const localEncryptionIcon = mustUnlockLocalData
    ? lockClosedOutline
    : localEncryption.configured
      ? shieldCheckmarkOutline
      : shieldOutline

  const syncLabel = !online
    ? 'offline'
    : syncing
      ? 'syncing…'
      : syncError
        ? 'sync failed'
        : null

  return (
    <IonPage>
      <IonHeader className="app-header">
        <IonToolbar>
          <IonTitle>
            Messages
            {syncLabel && (
              <span
                className={online ? 'sync-indicator' : 'sync-indicator is-offline'}
                title={syncError ?? undefined}
              >
                {syncLabel}
              </span>
            )}
          </IonTitle>
          <IonButtons slot="end">
            <IonButton
              fill="clear"
              className="refresh-button"
              aria-label="Local message protection"
              onClick={() => setLocalEncryptionOpen(true)}
            >
              <IonIcon slot="icon-only" icon={localEncryptionIcon} />
            </IonButton>
            <IonButton
              fill="clear"
              className="refresh-button"
              aria-label="Notification settings"
              onClick={() => {
                refreshNotificationState()
                setNotificationSettingsOpen(true)
              }}
            >
              <IonIcon slot="icon-only" icon={notificationsOutline} />
            </IonButton>
            <IonButton
              fill="clear"
              className="refresh-button"
              aria-label="Sync messages"
              disabled={syncing || !localEncryptionReady}
              onClick={() => void syncNow()}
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
            loading={conversationsStatus === 'loading'}
            onSelect={handleSelect}
            onNewConversation={handleNewConversation}
          />
          <ChatPanel
            key={activeConversation?.id ?? 'empty'}
            conversation={activeConversation}
            messages={messages}
            currentUserId={currentUserId}
            token={token}
            loading={messagesStatus === 'loading'}
            hasMoreMessages={hasMoreMessages}
            onLoadOlder={handleLoadOlder}
            onBack={handleBack}
            onSend={handleSend}
            onSendImage={handleSendImage}
          />
        </div>
      </IonContent>

      <NewConversationSheet
        isOpen={newConversationOpen}
        onDismiss={() => setNewConversationOpen(false)}
      />

      <IonModal
        isOpen={notificationSettingsOpen}
        onDidDismiss={() => setNotificationSettingsOpen(false)}
      >
        <IonHeader>
          <IonToolbar>
            <IonTitle>Notifications</IonTitle>
            <IonButtons slot="end">
              <IonButton onClick={() => setNotificationSettingsOpen(false)}>Close</IonButton>
            </IonButtons>
          </IonToolbar>
        </IonHeader>
        <IonContent className="ion-padding">
          <IonList>
            <IonItem>
              <IonLabel>
                <h2>Permission</h2>
                <p>{notificationPermission ?? 'unsupported'}</p>
              </IonLabel>
            </IonItem>
            <IonItem>
              <IonLabel>
                <h2>Push subscription (this device)</h2>
                <p>{hasPushSubscription ? 'Registered' : 'Not registered'}</p>
              </IonLabel>
            </IonItem>
          </IonList>
          <p style={{ marginTop: 12, opacity: 0.8 }}>
            If permission is blocked, enable notifications in your browser/site settings, then come back here.
          </p>
          <IonButton
            expand="block"
            disabled={notificationPermission === 'denied' || notificationPermission === 'unsupported'}
            onClick={async () => {
              await handleEnableNotifications()
              refreshNotificationState()
            }}
          >
            {notificationPermission === 'granted' ? 'Re-sync subscription' : 'Enable notifications'}
          </IonButton>
        </IonContent>
      </IonModal>

      <LocalEncryptionModal
        isOpen={localEncryptionOpen || mustUnlockLocalData}
        configured={localEncryption.configured}
        unlocked={localEncryption.unlocked}
        loading={localEncryption.loading}
        onSetup={localEncryption.setup}
        onUnlock={localEncryption.unlock}
        onLock={localEncryption.lock}
        onResetLocalData={localEncryption.resetLocalData}
        onDismiss={() => setLocalEncryptionOpen(false)}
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
