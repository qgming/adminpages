// 项目列表卡片：骨架屏 + 空态 + 信息区 + 底部按钮组（打开 / 删除）
import { Link } from 'react-router-dom'
import { ArrowUpRight, Calendar, FolderKanban, X } from 'lucide-react'
import type { Project } from '@/types'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'

interface Props {
  projects: Project[]
  loading: boolean
  emptyText?: string
  onDelete: (project: Project) => void
}

function formatCreatedDate(ts?: number): string | null {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return null
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export function ProjectList({
  projects,
  loading,
  emptyText = '还没有项目，点击右上角「新建项目」开始吧。',
  onDelete,
}: Props) {
  if (loading) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
        {Array.from({ length: 3 }).map((_, idx) => (
          <div
            key={idx}
            className="flex flex-col rounded-2xl bg-card p-5 ring-1 ring-foreground/10"
          >
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 animate-pulse rounded-xl bg-muted" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
                <div className="h-3 w-1/3 animate-pulse rounded bg-muted" />
              </div>
            </div>
            <div className="mt-5 h-9 w-full animate-pulse rounded-lg bg-muted" />
          </div>
        ))}
      </div>
    )
  }
  if (projects.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed bg-card/50 px-6 py-14 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
          <FolderKanban className="h-6 w-6" />
        </div>
        <p className="text-sm text-muted-foreground">{emptyText}</p>
      </div>
    )
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {projects.map((project) => (
        <ProjectCard key={project.id} project={project} onDelete={onDelete} />
      ))}
    </div>
  )
}

function ProjectCard({
  project,
  onDelete,
}: {
  project: Project
  onDelete: (project: Project) => void
}) {
  const href = `/admin/p/${encodeURIComponent(project.id)}`
  const created = formatCreatedDate(project.createdAt)

  return (
    <Card className="group relative flex flex-col gap-0 p-0 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:ring-primary/40">
      {/* 右上角删除按钮 */}
      <div className="absolute right-3 top-3 z-10">
        <DeleteProjectButton project={project} onDelete={onDelete} />
      </div>

      {/* 信息区：项目图标 + 名称 + ID + 创建日期 */}
      <div className="flex items-start gap-3.5 px-5 pt-5 pr-14">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary transition-colors group-hover:bg-primary/15">
          <FolderKanban className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold leading-snug">
            {project.name}
          </h2>
          <p className="mt-1 truncate font-mono text-xs text-muted-foreground">
            /{project.id}
          </p>
          {created && (
            <p className="mt-2 inline-flex items-center gap-1 text-[11px] text-muted-foreground/80">
              <Calendar className="h-3 w-3" />
              <span>创建于 {created}</span>
            </p>
          )}
        </div>
      </div>

      {/* 底部"打开"按钮 */}
      <div className="mt-4 border-t border-border/60 bg-muted/20 px-5 py-3">
        <Button
          variant="outline"
          asChild
          className="w-full justify-between bg-card transition-colors group-hover:border-primary/40 group-hover:text-primary"
        >
          <Link to={href}>
            <span>管理文件</span>
            <ArrowUpRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
          </Link>
        </Button>
      </div>
    </Card>
  )
}

function DeleteProjectButton({
  project,
  onDelete,
}: {
  project: Project
  onDelete: (project: Project) => void
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          variant="outline"
          size="icon"
          title="删除"
          aria-label={`删除项目 ${project.id}`}
          className="text-muted-foreground hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
        >
          <X className="h-4 w-4" />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>确认删除项目？</AlertDialogTitle>
          <AlertDialogDescription>
            将永久删除项目 <span className="font-mono">{project.id}</span>（
            {project.name}）及其下的<strong>全部文件</strong>，此操作不可撤销。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => onDelete(project)}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            删除
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
