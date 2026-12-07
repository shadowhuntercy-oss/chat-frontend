import {
  IonButton,
  IonContent,
  IonIcon,
  IonInput,
  IonPage,
  IonSpinner,
} from '@ionic/react'
import {
  chatbubblesOutline,
  eyeOffOutline,
  eyeOutline,
  lockClosedOutline,
  mailOutline,
  personAddOutline,
} from 'ionicons/icons'
import { RegisterSheet } from '../../components/register_sheet/RegisterSheet'
import {
  clearAuthError,
} from '../../store/slice/authSlice'
import './login.css'
import { useLoginPage } from './loginPage.hook'

export function LoginPage() {
  
  const { 
     email, setEmail,
        password, setPassword,
        showPassword, setShowPassword,
        registerOpen, setRegisterOpen,
        loading, error,
        handleSubmit,
        dispatch
  } = useLoginPage()

  return (
    <IonPage>
      <IonContent className="auth-content" scrollY>
        <div className="auth-shell">
          <div className="auth-card">
            <div className="brand-badge" aria-hidden="true">
              <IonIcon icon={chatbubblesOutline} />
            </div>

            <h1>Welcome back</h1>
            <p className="auth-subtitle">
              Sign in to pick up right where your conversations left off.
            </p>

            <form className="auth-form" onSubmit={handleSubmit}>
              <label className="field-label" htmlFor="login-email">
                Email
              </label>
              <IonInput
                id="login-email"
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

              <label className="field-label" htmlFor="login-password">
                Password
              </label>
              <IonInput
                id="login-password"
                className="auth-input"
                type={showPassword ? 'text' : 'password'}
                fill="outline"
                placeholder="Your password"
                autocomplete="current-password"
                value={password}
                disabled={loading}
                onIonInput={(event) => setPassword(event.detail.value ?? '')}
              >
                <IonIcon slot="start" icon={lockClosedOutline} aria-hidden="true" />
                <IonButton
                  type="button"
                  fill="clear"
                  slot="end"
                  className="password-toggle"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword((visible) => !visible)}
                >
                  <IonIcon
                    slot="icon-only"
                    icon={showPassword ? eyeOffOutline : eyeOutline}
                  />
                </IonButton>
              </IonInput>

              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}

              <IonButton
                type="submit"
                expand="block"
                className="primary-button auth-submit"
                disabled={loading}
              >
                {loading ? <IonSpinner name="crescent" /> : 'Sign in'}
              </IonButton>
            </form>

            <div className="auth-divider">
              <span>New to Ionic Messenger?</span>
            </div>

            <IonButton
              type="button"
              expand="block"
              fill="outline"
              className="secondary-button"
              onClick={() => {
                dispatch(clearAuthError())
                setRegisterOpen(true)
              }}
            >
              <IonIcon slot="start" icon={personAddOutline} />
              Create an account
            </IonButton>

            <p className="demo-hint">
              Accounts are served by the local <code>../serverless</code> API.
              Register first, then sign in with the same email and password.
            </p>
          </div>
        </div>

        <RegisterSheet
          isOpen={registerOpen}
          onDismiss={() => setRegisterOpen(false)}
        />
      </IonContent>
    </IonPage>
  )
}
