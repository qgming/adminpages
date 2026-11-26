// 管理员鉴权弹窗：支持首次设置管理员密码（含确认密码）与密码登录（弹窗内直接校验）
import { useState } from 'react'
import { KeyRound, AlertCircle, Eye, EyeOff, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { loginAdmin, setupAdminToken } from '@/api'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
  setupRequired?: boolean
  // 上一次鉴权失败的错误消息；为空表示是首次进入而非鉴权失败
  errorMessage?: string | null
  // 用户开始重新输入或关闭弹窗时，清除外部错误状态
  onErrorDismiss?: () => void
}

export function TokenPrompt({
  open,
  onOpenChange,
  onConfirm,
  setupRequired = false,
  errorMessage,
  onErrorDismiss,
}: Props) {
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)

  const resetForm = () => {
    setPassword('')
    setConfirmPassword('')
    setShowPassword(false)
    setShowConfirm(false)
    setLocalError(null)
  }

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      resetForm()
      onErrorDismiss?.()
    }
    onOpenChange(nextOpen)
  }

  const handlePasswordChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setPassword(e.target.value)
    setLocalError(null)
    if (errorMessage) onErrorDismiss?.()
  }

  const handleConfirmChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setConfirmPassword(e.target.value)
    setLocalError(null)
    if (errorMessage) onErrorDismiss?.()
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return

    if (password.length === 0 || password.trim().length === 0) {
      setLocalError('请输入管理员密码')
      return
    }

    if (setupRequired) {
      if (password.length < 8) {
        setLocalError('管理员密码长度至少为 8 位')
        return
      }
      if (password !== confirmPassword) {
        setLocalError('两次输入的密码不一致')
        return
      }
    }

    setSubmitting(true)
    setLocalError(null)
    try {
      if (setupRequired) {
        await setupAdminToken(password)
      } else {
        await loginAdmin(password)
      }
      resetForm()
      onErrorDismiss?.()
      onOpenChange(false)
      onConfirm()
    } catch (err) {
      setLocalError((err as Error).message)
    } finally {
      setSubmitting(false)
    }
  }

  const visibleError = localError ?? errorMessage
  const title = setupRequired ? '设置管理员密码' : '管理员登录'
  const description = setupRequired
    ? '首次部署后需要设置管理员密码（至少 8 位），密码会哈希后保存到 KV，设置成功后自动登录。'
    : '请输入管理员密码以访问后台，登录态通过 HttpOnly Cookie 安全保持。'

  const canSubmit =
    !submitting &&
    password.length > 0 &&
    password.trim().length > 0 &&
    (!setupRequired || confirmPassword.length > 0)

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-primary" />
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {visibleError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{visibleError}</span>
          </div>
        )}

        <form className="space-y-4" onSubmit={handleSubmit}>
          <div className="space-y-2">
            <Label htmlFor="admin-password">管理员密码</Label>
            <div className="relative">
              <Input
                id="admin-password"
                type={showPassword ? 'text' : 'password'}
                placeholder={setupRequired ? '至少 8 位字符' : '输入管理员密码'}
                value={password}
                onChange={handlePasswordChange}
                aria-invalid={!!visibleError}
                autoComplete={setupRequired ? 'new-password' : 'current-password'}
                className="pr-10"
                autoFocus
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                tabIndex={-1}
                aria-label={showPassword ? '隐藏密码' : '显示密码'}
                className="absolute inset-y-0 right-0 flex items-center px-3 text-muted-foreground hover:text-foreground"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          {setupRequired && (
            <div className="space-y-2">
              <Label htmlFor="admin-password-confirm">确认管理员密码</Label>
              <div className="relative">
                <Input
                  id="admin-password-confirm"
                  type={showConfirm ? 'text' : 'password'}
                  placeholder="再次输入管理员密码"
                  value={confirmPassword}
                  onChange={handleConfirmChange}
                  aria-invalid={!!visibleError}
                  autoComplete="new-password"
                  className="pr-10"
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm((v) => !v)}
                  tabIndex={-1}
                  aria-label={showConfirm ? '隐藏密码' : '显示密码'}
                  className="absolute inset-y-0 right-0 flex items-center px-3 text-muted-foreground hover:text-foreground"
                >
                  {showConfirm ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => handleOpenChange(false)}
              disabled={submitting}
            >
              取消
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {submitting ? '验证中…' : setupRequired ? '设置并登录' : '登录'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
