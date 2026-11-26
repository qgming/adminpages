// 项目详情页：项目信息 + 新建/编辑器 + 文件列表（带搜索与类型筛选）
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Files, RefreshCw, Search, X } from 'lucide-react'
import type { FileExt, FileItem, Project, SaveFileRequest } from '@/types'
import {
  listFiles,
  getFileContent,
  saveFile,
  deleteFile,
  UnauthorizedError,
} from '@/api'
import { useAuth } from '@/components/auth-context'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { AdminShell } from '@/components/admin-shell'
import { FileList } from '@/components/file-list'
import { FileEditor } from '@/components/file-editor'
import { ProjectInfoCard } from '@/components/project-info-card'
import { toast } from 'sonner'

type TypeFilter = 'all' | FileExt

const FILTER_OPTIONS: { value: TypeFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'json', label: 'JSON' },
  { value: 'md', label: 'MD' },
  { value: 'html', label: 'HTML' },
]

function extOf(filename: string): string {
  const i = filename.lastIndexOf('.')
  return i >= 0 ? filename.slice(i + 1).toLowerCase() : ''
}

type PendingAction =
  | { kind: 'back' }
  | { kind: 'cancel-edit' }
  | { kind: 'edit'; item: FileItem }

export function ProjectDetailPage() {
  const { projectId = '' } = useParams<{ projectId: string }>()
  const navigate = useNavigate()
  const { checked, authenticated, handleUnauthorized } = useAuth()

  const [project, setProject] = useState<Project | null>(null)
  const [items, setItems] = useState<FileItem[]>([])
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [loadingFilename, setLoadingFilename] = useState<string | null>(null)
  const [editing, setEditing] = useState<{
    item: FileItem
    content: string
  } | null>(null)
  const [editorResetSeed, setEditorResetSeed] = useState(0)
  const [editorDirty, setEditorDirty] = useState(false)
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all')

  const loadList = useCallback(async () => {
    if (!projectId) return
    setLoading(true)
    try {
      const { project, items } = await listFiles(projectId)
      setProject(project)
      setItems(Array.isArray(items) ? items : [])
    } catch (e) {
      if (e instanceof UnauthorizedError) {
        handleUnauthorized(e.setupRequired)
      } else {
        toast.error(`加载失败: ${(e as Error).message}`)
      }
    } finally {
      setLoading(false)
    }
  }, [handleUnauthorized, projectId])

  useEffect(() => {
    if (!checked || !authenticated) return
    const timer = window.setTimeout(() => {
      void loadList()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [checked, authenticated, loadList])

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return items.filter((item) => {
      if (typeFilter !== 'all' && extOf(item.filename) !== typeFilter) {
        return false
      }
      if (q && !item.filename.toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [items, searchQuery, typeFilter])

  const handleSave = async (req: SaveFileRequest) => {
    if (!projectId) return
    setSaving(true)
    try {
      await saveFile(projectId, req)
      const renamedNote =
        req.renameFrom && req.renameFrom !== req.filename
          ? `（原 ${req.renameFrom}）`
          : ''
      toast.success(`已保存 /${projectId}/${req.filename}${renamedNote}`)
      setEditing(null)
      setEditorDirty(false)
      setEditorResetSeed((n) => n + 1)
      await loadList()
    } catch (e) {
      if (e instanceof UnauthorizedError) {
        handleUnauthorized(e.setupRequired)
      } else {
        toast.error(`保存失败: ${(e as Error).message}`)
      }
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (item: FileItem) => {
    if (!projectId) return
    try {
      await deleteFile(projectId, { filename: item.filename })
      toast.success(`已删除 /${projectId}/${item.filename}`)
      if (editing && editing.item.filename === item.filename) {
        setEditing(null)
        setEditorDirty(false)
      }
      await loadList()
    } catch (e) {
      if (e instanceof UnauthorizedError) {
        handleUnauthorized(e.setupRequired)
      } else {
        toast.error(`删除失败: ${(e as Error).message}`)
      }
    }
  }

  // 编辑：走鉴权接口读取最新内容，绕开公开缓存
  const loadForEdit = useCallback(
    async (item: FileItem) => {
      if (!projectId || loadingFilename !== null) return
      setLoadingFilename(item.filename)
      try {
        const detail = await getFileContent(projectId, item.filename)
        setEditing({
          item: {
            filename: detail.filename,
            size: detail.size ?? item.size,
            updatedAt: detail.updatedAt ?? item.updatedAt,
          },
          content: detail.content,
        })
        setEditorDirty(false)
        window.scrollTo({ top: 0, behavior: 'smooth' })
      } catch (e) {
        if (e instanceof UnauthorizedError) {
          handleUnauthorized(e.setupRequired)
        } else {
          toast.error(`读取内容失败: ${(e as Error).message}`)
        }
      } finally {
        setLoadingFilename(null)
      }
    },
    [handleUnauthorized, loadingFilename, projectId],
  )

  const handleEditRequest = (item: FileItem) => {
    if (editorDirty) {
      setPendingAction({ kind: 'edit', item })
      return
    }
    void loadForEdit(item)
  }

  const handleBackClick = () => {
    if (editorDirty) {
      setPendingAction({ kind: 'back' })
      return
    }
    navigate('/admin')
  }

  const handleCancelEdit = () => {
    if (editorDirty) {
      setPendingAction({ kind: 'cancel-edit' })
      return
    }
    setEditing(null)
  }

  const handleConfirmDiscard = () => {
    const action = pendingAction
    setPendingAction(null)
    setEditorDirty(false)
    if (!action) return
    if (action.kind === 'back') {
      navigate('/admin')
    } else if (action.kind === 'cancel-edit') {
      setEditing(null)
    } else if (action.kind === 'edit') {
      void loadForEdit(action.item)
    }
  }

  const isFiltered = searchQuery.trim().length > 0 || typeFilter !== 'all'

  return (
    <AdminShell>
      <div className="px-4 py-5 sm:px-6 sm:py-8">
        <div className="mx-auto max-w-6xl space-y-6 sm:space-y-8">
          {/* 顶部返回 + 面包屑标题 */}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              size="icon"
              onClick={handleBackClick}
              title="返回项目列表"
              aria-label="返回项目列表"
            >
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-2xl font-bold tracking-tight sm:text-3xl">
                  {project ? project.name : projectId}
                </h1>
                <Badge variant="secondary" className="font-mono text-xs">
                  /{projectId}
                </Badge>
              </div>
            </div>
          </div>

          {/* 项目信息卡片（可编辑名称与 ID）；project 还没加载时不渲染 */}
          {project && (
            <ProjectInfoCard
              project={project}
              onProjectUpdated={setProject}
              onUnauthorized={handleUnauthorized}
            />
          )}

          <FileEditor
            editing={editing}
            saving={saving}
            resetSeed={editorResetSeed}
            onSave={handleSave}
            onCancel={handleCancelEdit}
            onDirtyChange={setEditorDirty}
          />

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Files className="h-5 w-5 text-primary" />
                {project ? `${project.name} 的文件` : '文件列表'}
                <Badge
                  variant="secondary"
                  aria-label={`文件数量 ${filteredItems.length}`}
                >
                  {isFiltered
                    ? `${filteredItems.length} / ${items.length}`
                    : items.length}
                </Badge>
              </CardTitle>
              <CardDescription>
                点击公开 URL 可直接预览，点复制按钮可一键复制完整地址，点编辑按钮可修改内容。
              </CardDescription>
              <CardAction>
                <Button
                  variant="outline"
                  size="icon"
                  onClick={loadList}
                  disabled={loading || !authenticated}
                  title="刷新"
                  aria-label="刷新文件列表"
                >
                  <RefreshCw
                    className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
                  />
                </Button>
              </CardAction>
            </CardHeader>
            <CardContent className="space-y-4">
              {items.length > 0 && (
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="relative flex-1 sm:max-w-xs">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="按文件名搜索…"
                      aria-label="搜索文件"
                      className="pl-9 pr-8"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        aria-label="清空搜索"
                        className="absolute inset-y-0 right-0 flex items-center px-2.5 text-muted-foreground hover:text-foreground"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  <div
                    className="flex flex-wrap gap-1.5"
                    role="group"
                    aria-label="按文件类型筛选"
                  >
                    {FILTER_OPTIONS.map((opt) => (
                      <Button
                        key={opt.value}
                        type="button"
                        size="sm"
                        variant={
                          typeFilter === opt.value ? 'default' : 'outline'
                        }
                        onClick={() => setTypeFilter(opt.value)}
                      >
                        {opt.label}
                      </Button>
                    ))}
                  </div>
                </div>
              )}

              <FileList
                projectId={projectId}
                items={filteredItems}
                loading={!checked || loading}
                emptyText={
                  isFiltered
                    ? '没有匹配当前搜索或筛选条件的文件。'
                    : '还没有文件，使用上方表单创建第一个吧。'
                }
                loadingFilename={loadingFilename}
                onEdit={handleEditRequest}
                onDelete={handleDelete}
              />
            </CardContent>
          </Card>
        </div>
      </div>

      <AlertDialog
        open={pendingAction !== null}
        onOpenChange={(open) => {
          if (!open) setPendingAction(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>放弃未保存的修改？</AlertDialogTitle>
            <AlertDialogDescription>
              当前编辑器中有尚未保存的内容，继续操作将会丢失这些修改。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>继续编辑</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmDiscard}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              放弃修改
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </AdminShell>
  )
}
