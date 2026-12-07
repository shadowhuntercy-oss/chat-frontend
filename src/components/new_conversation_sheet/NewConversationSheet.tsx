import { useMemo, useState } from 'react'
import {
  IonButton,
  IonContent,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonModal,
  IonSpinner,
} from '@ionic/react'
import { closeOutline, personAddOutline, searchOutline } from 'ionicons/icons'
import { useNavigate } from 'react-router-dom'
import { selectCurrentUser } from '../../store/slice/authSlice'
import {
  createConversation,
  selectUsers,
  selectUsersError,
  selectUsersStatus,
} from '../../store/slice/chatSlice'
import { useAppDispatch, useAppSelector } from '../../store/hooks'
import { Avatar } from '../avatar/Avatar'
import './new-conversation-sheet.css'

interface NewConversationSheetProps {
  isOpen: boolean
  onDismiss: () => void
}

export function NewConversationSheet({
  isOpen,
  onDismiss,
}: NewConversationSheetProps) {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const currentUser = useAppSelector(selectCurrentUser)
  const users = useAppSelector(selectUsers)
  const usersStatus = useAppSelector(selectUsersStatus)
  const usersError = useAppSelector(selectUsersError)

  const [query, setQuery] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const availableUsers = useMemo(() => {
    const search = query.trim().toLowerCase()
    return users
      .filter((user) => user.id !== currentUser?.id)
      .filter(
        (user) =>
          !search ||
          user.name.toLowerCase().includes(search) ||
          user.email.toLowerCase().includes(search),
      )
  }, [users, currentUser?.id, query])

  const close = () => {
    setQuery('')
    setBusyId(null)
    setError(null)
    onDismiss()
  }

  const startConversation = async (userId: string) => {
    if (!currentUser) return

    setBusyId(userId)
    setError(null)
    try {
      await dispatch(
        createConversation({
          channelId: 'general',
          participantIds: [currentUser.id, userId],
        }),
      ).unwrap()
      close()
      navigate('/messages', { replace: true })
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Unable to create conversation.',
      )
    } finally {
      setBusyId(null)
    }
  }

  return (
    <IonModal
      isOpen={isOpen}
      className="new-conversation-sheet"
      initialBreakpoint={0.8}
      breakpoints={[0, 0.8]}
      onDidDismiss={close}
    >
      <IonContent className="new-conversation-sheet__content" scrollY>
        <div className="new-conversation-sheet__inner">
          <div className="new-conversation-sheet__heading">
            <div>
              <span className="new-conversation-sheet__eyebrow">Serverless users</span>
              <h2>Start a conversation</h2>
            </div>
            <IonButton
              fill="clear"
              className="new-conversation-sheet__close"
              aria-label="Close new conversation"
              onClick={close}
            >
              <IonIcon slot="icon-only" icon={closeOutline} />
            </IonButton>
          </div>

          <p className="new-conversation-sheet__subtitle">
            Pick someone registered with the API. A new conversation is created with
            you as a participant.
          </p>

          <IonInput
            className="new-conversation-sheet__search"
            fill="outline"
            placeholder="Search by username or email"
            aria-label="Search users"
            value={query}
            onIonInput={(event) => setQuery(event.detail.value ?? '')}
          >
            <IonIcon slot="start" icon={searchOutline} aria-hidden="true" />
          </IonInput>

          {(error ?? usersError) && (
            <p className="new-conversation-sheet__error" role="alert">
              {error ?? usersError}
            </p>
          )}

          {usersStatus === 'loading' && users.length === 0 ? (
            <div className="new-conversation-sheet__empty" aria-label="Loading users">
              <IonSpinner name="crescent" />
              <span>Loading users…</span>
            </div>
          ) : availableUsers.length === 0 ? (
            <p className="new-conversation-sheet__empty">
              No users found. Register another account with the API first.
            </p>
          ) : (
            <IonList className="new-conversation-sheet__list" lines="none">
              {availableUsers.map((user) => (
                <IonItem
                  key={user.id}
                  button
                  detail={false}
                  disabled={busyId !== null}
                  onClick={() => void startConversation(user.id)}
                >
                  <Avatar slot="start" name={user.name} />
                  <IonLabel>
                    <h3>{user.name}</h3>
                    <p>{user.email}</p>
                  </IonLabel>
                  {busyId === user.id ? (
                    <IonSpinner slot="end" name="crescent" />
                  ) : (
                    <IonIcon
                      slot="end"
                      icon={personAddOutline}
                      aria-hidden="true"
                    />
                  )}
                </IonItem>
              ))}
            </IonList>
          )}
        </div>
      </IonContent>
    </IonModal>
  )
}
