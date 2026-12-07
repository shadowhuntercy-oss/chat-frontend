import { IonApp, IonRouterOutlet, setupIonicReact } from '@ionic/react'
import { IonReactRouter } from '@ionic/react-router'
import { Navigate, Route } from 'react-router-dom'
import { lazy, Suspense } from 'react'
import { LoadingSpinner } from './components/loading_spinner/LoadingSpinner'
import { selectCurrentUser } from './store/slice/authSlice'
import { useAppSelector } from './store/hooks'

const LoginPage = lazy(() =>
  import('./pages/login/LoginPage').then((module) => ({ default: module.LoginPage })),
)
const MessagesPage = lazy(() =>
  import('./pages/message/MessagesPage').then((module) => ({ default: module.MessagesPage })),
)

setupIonicReact()

function App() {
  const currentUser = useAppSelector(selectCurrentUser)

  return (
    <IonApp>
      <IonReactRouter>
        <IonRouterOutlet>
          <Route
            path="/login"
            element={
              currentUser ? (
                <Navigate to="/messages" replace />
              ) : (
                <Suspense fallback={<LoadingSpinner fullscreen message="Loading…" />}>
                  <LoginPage />
                </Suspense>
              )
            }
          />
          <Route
            path="/messages"
            element={
              currentUser ? (
                <Suspense fallback={<LoadingSpinner fullscreen message="Loading messages…" />}>
                  <MessagesPage />
                </Suspense>
              ) : (
                <Navigate to="/login" replace />
              )
            }
          />
          <Route
            path="/"
            element={
              <Navigate
                to={currentUser ? '/messages' : '/login'}
                replace
              />
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </IonRouterOutlet>
      </IonReactRouter>
    </IonApp>
  )
}

export default App
