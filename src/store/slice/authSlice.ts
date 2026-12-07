import { createAsyncThunk, createSlice } from '@reduxjs/toolkit'
import { login as loginApi, register as registerApi } from '../../api/endpoints'
import { ApiError } from '../../api/http'
import {
  clearSession,
  loadSessionUser,
  loadToken,
  saveSessionUser,
  saveToken,
} from '../storage'
import type { PublicUser } from '../types'

export interface LoginCredentials {
  email: string
  password: string
}

export interface RegisterDetails {
  name: string
  email: string
  password: string
}

export interface AuthState {
  currentUser: PublicUser | null
  token: string | null
  status: 'idle' | 'loading'
  error: string | null
  lastRegisteredName: string | null
}

function userIdFromPk(pk: string): string {
  return pk.replace(/^USER#/, '')
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message
  if (error instanceof Error && error.message) return error.message
  return fallback
}

const initialState: AuthState = {
  currentUser: loadSessionUser(),
  token: loadToken(),
  status: 'idle',
  error: null,
  lastRegisteredName: null,
}

export const login = createAsyncThunk<
  { user: PublicUser; token: string },
  LoginCredentials,
  { rejectValue: string }
>('auth/login', async ({ email, password }, { rejectWithValue }) => {
  try {
    const response = await loginApi({ email: email.trim(), password })
    const user: PublicUser = {
      id: userIdFromPk(response.user.PK),
      name: response.user.username,
      email: response.user.email,
    }
    return { user, token: response.token }
  } catch (error) {
    return rejectWithValue(errorMessage(error, 'Unable to sign in.'))
  }
})

export const register = createAsyncThunk<
  { user: PublicUser; token: string; name: string },
  RegisterDetails,
  { rejectValue: string }
>('auth/register', async ({ name, email, password }, { rejectWithValue }) => {
  try {
    const response = await registerApi({
      username: name.trim(),
      email: email.trim(),
      password,
    })
    const user: PublicUser = {
      id: userIdFromPk(response.user.PK),
      name: response.user.username,
      email: response.user.email,
    }
    return { user, token: response.token, name: name.trim() }
  } catch (error) {
    return rejectWithValue(errorMessage(error, 'Unable to create account.'))
  }
})

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    logout(state) {
      state.currentUser = null
      state.token = null
      state.error = null
      state.lastRegisteredName = null
      clearSession()
    },
    clearAuthError(state) {
      state.error = null
    },
    clearRegisteredName(state) {
      state.lastRegisteredName = null
    },
  },
  extraReducers(builder) {
    builder
      .addCase(login.pending, (state) => {
        state.status = 'loading'
        state.error = null
      })
      .addCase(login.fulfilled, (state, action) => {
        state.status = 'idle'
        state.currentUser = action.payload.user
        state.token = action.payload.token
        saveSessionUser(action.payload.user)
        saveToken(action.payload.token)
      })
      .addCase(login.rejected, (state, action) => {
        state.status = 'idle'
        state.error = action.payload ?? action.error.message ?? 'Unable to sign in.'
      })
      .addCase(register.pending, (state) => {
        state.status = 'loading'
        state.error = null
      })
      .addCase(register.fulfilled, (state, action) => {
        state.status = 'idle'
        state.lastRegisteredName = action.payload.name
        state.currentUser = action.payload.user
        state.token = action.payload.token
        saveSessionUser(action.payload.user)
        saveToken(action.payload.token)
      })
      .addCase(register.rejected, (state, action) => {
        state.status = 'idle'
        state.error = action.payload ?? action.error.message ?? 'Unable to create account.'
      })
  },
})

export const { logout, clearAuthError, clearRegisteredName } = authSlice.actions
export const authReducer = authSlice.reducer

export function selectCurrentUser(state: { auth: AuthState }) {
  return state.auth.currentUser
}

export function selectAuthToken(state: { auth: AuthState }) {
  return state.auth.token
}

export function selectAuthStatus(state: { auth: AuthState }) {
  return state.auth.status
}

export function selectAuthError(state: { auth: AuthState }) {
  return state.auth.error
}

export function selectLastRegisteredName(state: { auth: AuthState }) {
  return state.auth.lastRegisteredName
}
