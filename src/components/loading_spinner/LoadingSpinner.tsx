import { IonSpinner } from '@ionic/react'
import './loading-spinner.css'

interface LoadingSpinnerProps {
  message?: string
  fullscreen?: boolean
}

export function LoadingSpinner({
  message = 'Loading…',
  fullscreen = false,
}: LoadingSpinnerProps) {
  return (
    <div
      className={
        fullscreen ? 'loading-spinner loading-spinner--fullscreen' : 'loading-spinner'
      }
      role="status"
      aria-live="polite"
    >
      <IonSpinner name="crescent" />
      {message ? <p className="loading-spinner__message">{message}</p> : null}
    </div>
  )
}
