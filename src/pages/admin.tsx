// 管理后台首页：项目卡片列表 + 新建项目
import { useCallback, useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { Project } from '@/types'
import {
  listProjects,
  createProject,
  deleteProject,
  UnauthorizedError,
} from '@/api'
import { useAuth } from '@/components/auth-context'
import { Button } from '@/components/ui/button'
import { AdminShell } from '@/components/admin-shell'
import { ProjectList } from '@/components/project-list'
import { ProjectCreator } from '@/components/project-creator'
import { toast } from 'sonner'

export function ProjectListPage() {
  const { checked, authenticated, handleUnauthorized } = useAuth()
  const [projects, setProjects] = useState<Project[]>([])
  const [loading, setLoading] = useState(false)
  const [creating, setCreating] = useState(false)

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

  return (
    <AdminShell>
      <div className="px-4 py-5 sm:px-6 sm:py-8">
        <div className="mx-auto max-w-6xl space-y-6 sm:space-y-8">
          <section className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h1 className="text-3xl font-bold tracking-tight">项目</h1>
            </div>
            <div className="flex gap-2">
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
            projects={projects}
            loading={!checked || loading}
            onDelete={handleDelete}
          />
        </div>
      </div>
    </AdminShell>
  )
}
