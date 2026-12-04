import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { UserDto } from '@shared/types'
import { api, tokenStore } from './api'

interface AuthState {
  user: UserDto | null
  loading: boolean
  login: (email: string, password: string) => Promise<void>
  register: (name: string, email: string, password: string) => Promise<void>
  logout: () => Promise<void>
}

const Ctx = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserDto | null>(null)
  const [loading, setLoading] = useState(() => !!tokenStore.get())
  const qc = useQueryClient()

  useEffect(() => {
    if (!tokenStore.get()) return
    api<{ user: UserDto }>('/auth/me')
      .then((r) => setUser(r.user))
      .catch(() => tokenStore.clear())
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    const h = () => {
      setUser(null)
      qc.clear()
    }
    window.addEventListener('chainwitness:unauthenticated', h)
    return () => window.removeEventListener('chainwitness:unauthenticated', h)
  }, [qc])

  const login = useCallback(async (email: string, password: string) => {
    const r = await api<{ token: string; user: UserDto }>('/auth/login', { body: { email, password } })
    tokenStore.set(r.token)
    setUser(r.user)
  }, [])
  const register = useCallback(async (name: string, email: string, password: string) => {
    const r = await api<{ token: string; user: UserDto }>('/auth/register', { body: { name, email, password } })
    tokenStore.set(r.token)
    setUser(r.user)
  }, [])
  const logout = useCallback(async () => {
    await api('/auth/logout', { method: 'POST', body: {} }).catch(() => undefined)
    tokenStore.clear()
    setUser(null)
    qc.clear()
  }, [qc])

  const value = useMemo(() => ({ user, loading, login, register, logout }), [user, loading, login, register, logout])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useAuth(): AuthState {
  const v = useContext(Ctx)
  if (!v) throw new Error('useAuth outside AuthProvider')
  return v
}
