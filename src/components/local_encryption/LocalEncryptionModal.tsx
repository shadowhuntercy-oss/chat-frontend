import { useEffect, useState } from 'react'
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonModal,
  IonNote,
  IonTitle,
  IonToolbar,
} from '@ionic/react'

interface LocalEncryptionModalProps {
  isOpen: boolean
  configured: boolean
  unlocked: boolean
  loading: boolean
  onSetup: (passcode: string) => Promise<void>
  onUnlock: (passcode: string) => Promise<void>
  onLock: () => void
  onResetLocalData: () => Promise<void>
  onDismiss: () => void
}

const MIN_PASSCODE_LENGTH = 4

/**
 * Passcode gate for local-at-rest message encryption. When protection is
 * configured but the key is not in memory, the modal cannot be dismissed.
 */
export function LocalEncryptionModal({
  isOpen,
  configured,
  unlocked,
  loading,
  onSetup,
  onUnlock,
  onLock,
  onResetLocalData,
  onDismiss,
}: LocalEncryptionModalProps) {
  const [passcode, setPasscode] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const mustUnlock = configured && !unlocked
  const settingUp = !configured

  useEffect(() => {
    if (!isOpen) return
    setPasscode('')
    setConfirmation('')
    setError(null)
    setBusy(false)
  }, [isOpen, configured])

  const handleSubmit = async () => {
    if (busy) return
    setError(null)

    if (settingUp) {
      if (passcode.length < MIN_PASSCODE_LENGTH) {
        setError(`Use at least ${MIN_PASSCODE_LENGTH} characters.`)
        return
      }
      if (passcode !== confirmation) {
        setError('The passcodes do not match.')
        return
      }
    } else if (!passcode) {
      setError('Enter your passcode.')
      return
    }

    setBusy(true)
    try {
      if (settingUp) {
        await onSetup(passcode)
      } else {
        await onUnlock(passcode)
      }
      setPasscode('')
      setConfirmation('')
      onDismiss()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  const handleReset = async () => {
    const confirmed = window.confirm(
      'Forget the passcode and delete locally stored messages? They will sync again from the server next time.',
    )
    if (!confirmed) return
    setBusy(true)
    setError(null)
    try {
      await onResetLocalData()
      onDismiss()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Something went wrong.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <IonModal
      isOpen={isOpen}
      backdropDismiss={!mustUnlock}
      onDidDismiss={onDismiss}
    >
      <IonHeader>
        <IonToolbar>
          <IonTitle>
            {mustUnlock
              ? 'Unlock messages'
              : configured
                ? 'Local protection'
                : 'Protect local messages'}
          </IonTitle>
          {!mustUnlock && (
            <IonButtons slot="end">
              <IonButton onClick={onDismiss}>Close</IonButton>
            </IonButtons>
          )}
        </IonToolbar>
      </IonHeader>
      <IonContent className="ion-padding">
        {loading ? (
          <p>Checking local protection…</p>
        ) : configured && unlocked ? (
          <>
            <p>
              Message text and conversation previews are encrypted in this
              browser&apos;s database. The key is only in memory until you lock
              or reload.
            </p>
            <IonNote className="ion-padding-bottom">
              While protection is on, background sync and push caching wait
              until you unlock the app.
            </IonNote>
            <IonButton expand="block" color="medium" onClick={onLock}>
              Lock now
            </IonButton>
            <IonButton
              expand="block"
              fill="outline"
              color="danger"
              disabled={busy}
              onClick={() => void handleReset()}
            >
              Forgot passcode? Delete local data
            </IonButton>
          </>
        ) : (
          <>
            <p>
              {mustUnlock
                ? 'Enter your passcode to decrypt messages stored on this device.'
                : 'Set a passcode to encrypt new messages and conversation previews in this browser. The passcode is never sent to the server.'}
            </p>
            <IonList>
              <IonItem>
                <IonLabel position="stacked">
                  {mustUnlock ? 'Passcode' : 'New passcode'}
                </IonLabel>
                <IonInput
                  type="password"
                  value={passcode}
                  autocomplete="current-password"
                  onIonInput={(event) => setPasscode(event.detail.value ?? '')}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void handleSubmit()
                  }}
                />
              </IonItem>
              {settingUp && (
                <IonItem>
                  <IonLabel position="stacked">Confirm passcode</IonLabel>
                  <IonInput
                    type="password"
                    value={confirmation}
                    autocomplete="new-password"
                    onIonInput={(event) =>
                      setConfirmation(event.detail.value ?? '')
                    }
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void handleSubmit()
                    }}
                  />
                </IonItem>
              )}
            </IonList>
            {error && (
              <IonNote color="danger" className="ion-padding-top">
                {error}
              </IonNote>
            )}
            <IonButton
              expand="block"
              className="ion-margin-top"
              disabled={busy}
              onClick={() => void handleSubmit()}
            >
              {busy
                ? 'Working…'
                : mustUnlock
                  ? 'Unlock'
                  : 'Enable protection'}
            </IonButton>
            {mustUnlock && (
              <IonButton
                expand="block"
                fill="clear"
                color="medium"
                disabled={busy}
                onClick={() => void handleReset()}
              >
                Forgot passcode? Delete local data
              </IonButton>
            )}
            <IonNote className="ion-padding-top">
              Without the passcode, locally cached messages cannot be read.
              Messages stay encrypted on the server and can be re-synced.
            </IonNote>
          </>
        )}
      </IonContent>
    </IonModal>
  )
}
