import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAppDispatch, useAppSelector } from '../../store/hooks'
import { clearAuthError, login, selectAuthError, selectAuthStatus } from '../../store/slice/authSlice'


export const useLoginPage = () => {
    const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
     const dispatch = useAppDispatch()
      const navigate = useNavigate()
      const status = useAppSelector(selectAuthStatus)
      const authError = useAppSelector(selectAuthError)
    
      const [email, setEmail] = useState('')
      const [password, setPassword] = useState('')
      const [showPassword, setShowPassword] = useState(false)
      const [formError, setFormError] = useState<string | null>(null)
      const [registerOpen, setRegisterOpen] = useState(false)
    
      const loading = status === 'loading'
      const error = formError ?? authError
    
      useEffect(() => {
        dispatch(clearAuthError())
      }, [dispatch])
    
      const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault()
        setFormError(null)
        dispatch(clearAuthError())
    
        if (!EMAIL_PATTERN.test(email.trim())) {
          setFormError('Please enter a valid email address.')
          return
        }
        if (password.length === 0) {
          setFormError('Please enter your password.')
          return
        }
    
        try {
          await dispatch(login({ email: email.trim(), password })).unwrap()
          navigate('/messages', { replace: true })
        } catch {
          // The error message is stored in Redux and rendered below the form.
        }
      }

    return {
        email, setEmail,
        password, setPassword,
        showPassword, setShowPassword,
        formError, setFormError,
        registerOpen, setRegisterOpen,
        loading, error,
        handleSubmit,
        dispatch
    }

}