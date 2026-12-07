import { IonApp, IonRouterOutlet, setupIonicReact } from '@ionic/react'
import { IonReactRouter } from '@ionic/react-router'
import { Navigate, Route } from 'react-router-dom'
import { LoginPage } from './pages/login/LoginPage'
import { MessagesPage } from './pages/message/MessagesPage'
import { selectCurrentUser } from './store/slice/authSlice'
import { useAppSelector } from './store/hooks'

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
              currentUser ? <Navigate to="/messages" replace /> : <LoginPage />
            }
          />
          <Route
            path="/messages"
            element={
              currentUser ? <MessagesPage /> : <Navigate to="/login" replace />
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
