// 管理后台首页：项目卡片列表 + 搜索 + 新建项目
import { useCallback, useEffect, useMemo, useState } from 'react'
import { RefreshCw, Search, X } from 'lucide-react'
import type { Project } from '@/types'
import {
  listProjects,
  createProject,
  deleteProject,
  UnauthorizedError,
} from '@/api'
import { useAuth } from '@/components/auth-context'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { AdminShell } from '@/components/admin-shell'
import { ProjectList } from '@/components/project-list'
import { ProjectCreator } from '@/components/project-creator'
import { toast } from 'sonner'

export function ProjectListPage() {
  const { checked, authenticated, handleUnauthorized } = useAuth()
  const [projects, setProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(false)
  const [creating, setCreating] = useState(false)
  const [query, setQuery] = useState('')

  const loadList = useCallback(async () => {
    setLoading(true)
    try {
      const { projects } = await listProjects()
      setProjects(Array.isArray(projects) ? projects : [])
    } catch (e) {
      if (e instanceof UnauthorizedError) {
        handleUnauthorized(e.setupRequired)
      } else {
        toast.error(`加载失败: ${(e as Error).message}`)
      }
    } finally {
      setLoading(false)
    }
  }, [handleUnauthorized])

  useEffect(() => {
    if (!checked || !authenticated) return
    const timer = window.setTimeout(() => {
      void loadList()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [checked, authenticated, loadList])

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return projects
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q),
    )
  }, [projects, query])

  const handleCreate = async (req: { id: string; name: string }) => {
    setCreating(true)
    try {
      await createProject(req)
      toast.success(`已创建项目 ${req.id}`)
      await loadList()
      return true
    } catch (e) {
      if (e instanceof UnauthorizedError) {
        handleUnauthorized(e.setupRequired)
      } else {
        toast.error(`创建失败: ${(e as Error).message}`)
      }
      return false
    } finally {
      setCreating(false)
    }
  }

  const handleDelete = async (project: Project) => {
    try {
      await deleteProject(project.id)
      toast.success(`已删除项目 ${project.id}`)
      await loadList()
    } catch (e) {
      if (e instanceof UnauthorizedError) {
        handleUnauthorized(e.setupRequired)
      } else {
        toast.error(`删除失败: ${(e as Error).message}`)
      }
    }
  }

  const isFiltered = query.trim().length > 0

  return (
    <AdminShell>
      <div className="px-4 py-5 sm:px-6 sm:py-8">
        <div className="mx-auto max-w-6xl space-y-6 sm:space-y-8">
          <section className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2.5">
                <h1 className="text-3xl font-bold tracking-tight">项目</h1>
                {authenticated && !loading && (
                  <Badge variant="secondary" className="font-mono text-xs">
                    {isFiltered
                      ? `${filteredProjects.length} / ${projects.length}`
                      : projects.length}
                  </Badge>
                )}
              </div>
              <p className="text-sm text-muted-foreground">
                按项目组织你的 JSON、Markdown 与 HTML 文件，每个项目拥有独立公开路径前缀。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {projects.length > 0 && (
                <div className="relative flex-1 sm:w-56 sm:flex-initial">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜索项目名或 ID…"
                    aria-label="搜索项目"
                    className="pl-9 pr-8"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      aria-label="清空搜索"
                      className="absolute inset-y-0 right-0 flex items-center px-2.5 text-muted-foreground hover:text-foreground"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}
              <Button
                variant="outline"
                size="icon"
                onClick={loadList}
                disabled={loading || !authenticated}
                title="刷新"
                aria-label="刷新项目列表"
              >
                <RefreshCw
                  className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
                />
              </Button>
              <ProjectCreator creating={creating} onCreate={handleCreate} />
            </div>
          </section>

          <ProjectList
            projects={filteredProjects}
            loading={!checked || loading}
            emptyText={
              isFiltered
                ? '没有匹配当前搜索词的项目。'
                : '还没有项目，点击右上角「新建项目」开始吧。'
            }
            onDelete={handleDelete}
          />
        </div>
      </div>
    </AdminShell>
  )
}
