import { createContext, useContext } from 'react'

export interface AuthContextValue {
  checked: boolean
  authenticated: boolean
  setupRequired: boolean
  envManaged: boolean
  promptOpen: boolean
  authError: string | null
  setPromptOpen: (open: boolean) => void
  clearAuthError: () => void
  handleUnauthorized: (setupRequired?: boolean) => void
  logout: () => Promise<void>
  refreshAuth: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | undefined>(
  undefined,
)

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth 必须在 AuthProvider 内使用')
  return ctx
}
