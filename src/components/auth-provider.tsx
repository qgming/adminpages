// 管理后台统一鉴权 Provider：自动检测 auth-status，管理登录弹窗与登出状态
import { useCallback, useEffect, useState } from 'react'
import { Outlet } from 'react-router-dom'
import { KeyRound } from 'lucide-react'
import { toast } from 'sonner'
import { getAuthStatus, logoutAdmin } from '@/api'
import { AuthContext } from '@/components/auth-context'
import { TokenPrompt } from '@/components/token-prompt'
import { Button } from '@/components/ui/button'

export function AuthProvider() {
  const [checked, setChecked] = useState(false)
  const [authenticated, setAuthenticated] = useState(false)
  const [setupRequired, setSetupRequired] = useState(false)
  const [envManaged, setEnvManaged] = useState(false)
  const [promptOpen, setPromptOpen] = useState(false)
  const [authError, setAuthError] = useState<string | null>(null)

  const refreshAuth = useCallback(async () => {
    try {
      const status = await getAuthStatus()
      setSetupRequired(status.setupRequired)
      setAuthenticated(status.authenticated)
      setEnvManaged(status.envManaged)
      setPromptOpen(!status.authenticated)
      if (status.authenticated) {
        setAuthError(null)
      }
    } catch (err) {
      setAuthenticated(false)
      setAuthError((err as Error).message || '无法连接管理服务')
      setPromptOpen(true)
    } finally {
      setChecked(true)
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshAuth()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [refreshAuth])

  const handleUnauthorized = useCallback((setup = false) => {
    const msg = setup ? '请先设置管理员密码' : '登录已过期，请重新登录'
    setSetupRequired(setup)
    setAuthenticated(false)
    setAuthError(msg)
    setPromptOpen(true)
    toast.error(msg)
  }, [])

  const logout = useCallback(async () => {
    try {
      await logoutAdmin()
    } finally {
      setAuthenticated(false)
      setAuthError(null)
      setPromptOpen(true)
    }
  }, [])

  const clearAuthError = useCallback(() => {
    setAuthError(null)
  }, [])

  const handleAuthConfirm = useCallback(() => {
    setAuthenticated(true)
    setSetupRequired(false)
    setAuthError(null)
    void getAuthStatus()
      .then((status) => {
        setSetupRequired(status.setupRequired)
        setAuthenticated(status.authenticated)
        setEnvManaged(status.envManaged)
      })
      .catch(() => {
        // 登录已成功，忽略辅助刷新错误
      })
  }, [])

  return (
    <AuthContext.Provider
      value={{
        checked,
        authenticated,
        setupRequired,
        envManaged,
        promptOpen,
        authError,
        setPromptOpen,
        clearAuthError,
        handleUnauthorized,
        logout,
        refreshAuth,
      }}
    >
      <Outlet />
      {checked && !authenticated && !promptOpen && (
        <div className="fixed right-4 top-4 z-50">
          <Button
            size="sm"
            onClick={() => setPromptOpen(true)}
            className="shadow-md"
          >
            <KeyRound className="mr-1.5 h-4 w-4" />
            {setupRequired ? '设置管理员密码' : '登录管理后台'}
          </Button>
        </div>
      )}
      <TokenPrompt
        open={promptOpen}
        onOpenChange={setPromptOpen}
        onConfirm={handleAuthConfirm}
        setupRequired={setupRequired}
        errorMessage={authError}
        onErrorDismiss={clearAuthError}
      />
    </AuthContext.Provider>
  )
}
