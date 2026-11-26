// 新建项目弹窗：英文 ID + 中文名
import { useState } from 'react'
import { FolderPlus } from 'lucide-react'
import { validateProjectId } from '@/lib/project-id'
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
  DialogTrigger,
} from '@/components/ui/dialog'

interface Props {
  creating: boolean
  onCreate: (req: { id: string; name: string }) => boolean | Promise<boolean>
}

export function ProjectCreator({ creating, onCreate }: Props) {
  const [open, setOpen] = useState(false)
  const [id, setId] = useState('')
  const [name, setName] = useState('')

  const idError = id.length > 0 ? validateProjectId(id) : null
  const idValid = id.length > 0 && idError === null
  const nameValid = name.trim().length > 0 && name.trim().length <= 32
  const canSubmit = !creating && idValid && nameValid

  const reset = () => {
    setId('')
    setName('')
  }

  const handleSubmit = async () => {
    if (!canSubmit) return
    const created = await onCreate({ id, name: name.trim() })
    if (created) {
      reset()
      setOpen(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <FolderPlus className="mr-2 h-4 w-4" />
          新建项目
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FolderPlus className="h-5 w-5 text-primary" />
            新建项目
          </DialogTitle>
          <DialogDescription>
            英文 ID 将作为公开访问路径段，例如 ID 为 <code>blog</code> 时，
            文件可通过 <code>/blog/&lt;filename&gt;</code> 访问。
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="proj-id">项目 ID（英文）</Label>
            <Input
              id="proj-id"
              placeholder="例如 blog / docs / app"
              value={id}
              onChange={(e) => setId(e.target.value.toLowerCase())}
              aria-invalid={!!idError}
              autoComplete="off"
              spellCheck={false}
              onKeyDown={(e) => e.key === 'Enter' && void handleSubmit()}
            />
            {idError && <p className="text-xs text-destructive">{idError}</p>}
          </div>
          <div className="space-y-2">
            <Label htmlFor="proj-name">项目名称（中文）</Label>
            <Input
              id="proj-name"
              placeholder="例如 我的博客"
              value={name}
              onChange={(e) => setName(e.target.value)}
              aria-invalid={name.length > 0 && !nameValid}
              autoComplete="off"
              onKeyDown={(e) => e.key === 'Enter' && void handleSubmit()}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)}>
            取消
          </Button>
          <Button onClick={handleSubmit} disabled={!canSubmit}>
            {creating ? '创建中…' : '创建项目'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
