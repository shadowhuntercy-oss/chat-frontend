import { useState } from 'react'
import {
  IonButton,
  IonContent,
  IonIcon,
  IonInput,
  IonModal,
  IonSpinner,
} from '@ionic/react'
import { closeOutline, lockClosedOutline, mailOutline, personOutline } from 'ionicons/icons'
import { useNavigate } from 'react-router-dom'
import { useAppDispatch, useAppSelector } from '../../store/hooks'
import {
  clearAuthError,
  register,
  selectAuthError,
  selectAuthStatus,
} from '../../store/slice/authSlice'
import './register-sheet.css'

interface RegisterSheetProps {
  isOpen: boolean
  onDismiss: () => void
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function RegisterSheet({ isOpen, onDismiss }: RegisterSheetProps) {
  const dispatch = useAppDispatch()
  const navigate = useNavigate()
  const status = useAppSelector(selectAuthStatus)
  const authError = useAppSelector(selectAuthError)

  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)

  const loading = status === 'loading'
  const error = localError ?? authError

  const resetForm = () => {
    setName('')
    setEmail('')
    setPassword('')
    setConfirmPassword('')
    setLocalError(null)
    dispatch(clearAuthError())
  }

  const handleDismiss = () => {
    resetForm()
    onDismiss()
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setLocalError(null)
    dispatch(clearAuthError())

    if (name.trim().length < 3) {
      setLocalError('Please enter at least 3 characters for your name.')
      return
    }
    if (!EMAIL_PATTERN.test(email.trim())) {
      setLocalError('Please enter a valid email address.')
      return
    }
    if (password.length < 6) {
      setLocalError('Your password must be at least 6 characters.')
      return
    }
    if (password !== confirmPassword) {
      setLocalError('The passwords do not match.')
      return
    }

    try {
      await dispatch(
        register({ name: name.trim(), email: email.trim(), password }),
      ).unwrap()
      handleDismiss()
      navigate('/messages', { replace: true })
    } catch {
      // The error message is stored in Redux and rendered below the form.
    }
  }

  return (
    <IonModal
      isOpen={isOpen}
      className="register-sheet"
      initialBreakpoint={0.94}
      breakpoints={[0, 0.94]}
      onDidDismiss={handleDismiss}
    >
      <IonContent className="register-sheet__content" scrollY>
        <div className="register-sheet__inner">
          <div className="register-sheet__heading">
            <div>
              <span className="register-sheet__eyebrow">Join the conversation</span>
              <h2>Create your account</h2>
            </div>
            <IonButton
              fill="clear"
              className="register-sheet__close"
              aria-label="Close registration"
              onClick={handleDismiss}
            >
              <IonIcon slot="icon-only" icon={closeOutline} />
            </IonButton>
          </div>

          <p className="register-sheet__subtitle">
            It only takes a moment. Your chats will be waiting right here.
          </p>

          <form className="register-form" onSubmit={handleSubmit}>
            <label className="field-label" htmlFor="register-name">
              Full name
            </label>
            <IonInput
              id="register-name"
              className="auth-input"
              fill="outline"
              placeholder="Gordon Ramsey"
              autocomplete="name"
              value={name}
              disabled={loading}
              onIonInput={(event) => setName(event.detail.value ?? '')}
            >
              <IonIcon slot="start" icon={personOutline} aria-hidden="true" />
            </IonInput>

            <label className="field-label" htmlFor="register-email">
              Email
            </label>
            <IonInput
              id="register-email"
              className="auth-input"
              type="email"
              inputmode="email"
              fill="outline"
              placeholder="you@example.com"
              autocomplete="email"
              value={email}
              disabled={loading}
              onIonInput={(event) => setEmail(event.detail.value ?? '')}
            >
              <IonIcon slot="start" icon={mailOutline} aria-hidden="true" />
            </IonInput>

            <label className="field-label" htmlFor="register-password">
              Password
            </label>
            <IonInput
              id="register-password"
              className="auth-input"
              type="password"
              fill="outline"
              placeholder="At least 6 characters"
              autocomplete="new-password"
              value={password}
              disabled={loading}
              onIonInput={(event) => setPassword(event.detail.value ?? '')}
            >
              <IonIcon slot="start" icon={lockClosedOutline} aria-hidden="true" />
            </IonInput>

            <label className="field-label" htmlFor="register-confirm">
              Confirm password
            </label>
            <IonInput
              id="register-confirm"
              className="auth-input"
              type="password"
              fill="outline"
              placeholder="Repeat your password"
              autocomplete="new-password"
              value={confirmPassword}
              disabled={loading}
              onIonInput={(event) => setConfirmPassword(event.detail.value ?? '')}
            >
              <IonIcon slot="start" icon={lockClosedOutline} aria-hidden="true" />
            </IonInput>

            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}

            <IonButton
              type="submit"
              expand="block"
              className="primary-button register-submit"
              disabled={loading}
            >
              {loading ? <IonSpinner name="crescent" /> : 'Create account'}
            </IonButton>

            <IonButton
              type="button"
              expand="block"
              fill="clear"
              className="register-cancel"
              disabled={loading}
              onClick={handleDismiss}
            >
              Maybe later
            </IonButton>
          </form>
        </div>
      </IonContent>
    </IonModal>
  )
}
