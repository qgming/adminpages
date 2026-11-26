// 文件列表：桌面表格、移动端卡片，支持复制完整公开 URL、查看大小与更新时间、编辑、删除和外链打开
import { useEffect, useRef, useState } from 'react'
import {
  Pencil,
  Trash2,
  ExternalLink,
  Copy,
  Check,
  Loader2,
} from 'lucide-react'
import { toast } from 'sonner'
import type { FileItem } from '@/types'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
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
  projectId: string
  items: FileItem[]
  loading: boolean
  emptyText?: string
  loadingFilename?: string | null
  onEdit: (item: FileItem) => void
  onDelete: (item: FileItem) => void
}

function extOf(filename: string): string {
  const i = filename.lastIndexOf('.')
  return i >= 0 ? filename.slice(i + 1) : ''
}

function formatSize(bytes?: number): string {
  if (typeof bytes !== 'number' || Number.isNaN(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function formatUpdatedAt(ts?: number): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) return '—'
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const EXT_VARIANT: Record<string, 'default' | 'secondary' | 'outline'> = {
  json: 'default',
  md: 'secondary',
  html: 'outline',
}

async function copyFullUrl(path: string): Promise<boolean> {
  const fullUrl = `${window.location.origin}${path}`
  try {
    await navigator.clipboard.writeText(fullUrl)
    toast.success(`已复制 ${fullUrl}`)
    return true
  } catch {
    toast.error('复制失败，请手动复制链接')
    return false
  }
}

export function FileList({
  projectId,
  items,
  loading,
  emptyText = '还没有文件，使用上方表单创建第一个吧。',
  loadingFilename = null,
  onEdit,
  onDelete,
}: Props) {
  const [copiedFilename, setCopiedFilename] = useState<string | null>(null)
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  const handleCopy = async (filename: string, url: string) => {
    const ok = await copyFullUrl(url)
    if (!ok) return
    setCopiedFilename(filename)
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current)
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedFilename(null)
    }, 1800)
  }

  if (loading) {
    return (
      <div className="space-y-2.5" aria-busy="true">
        {Array.from({ length: 3 }).map((_, idx) => (
          <div
            key={idx}
            className="flex items-center justify-between gap-4 rounded-xl border bg-card px-4 py-3"
          >
            <div className="flex flex-1 items-center gap-3">
              <div className="h-5 w-12 animate-pulse rounded-full bg-muted" />
              <div className="h-4 w-40 animate-pulse rounded bg-muted" />
            </div>
            <div className="h-4 w-24 animate-pulse rounded bg-muted" />
          </div>
        ))}
      </div>
    )
  }
  if (items.length === 0) {
    return (
      <div className="rounded-xl border border-dashed bg-muted/30 py-12 text-center text-sm text-muted-foreground">
        {emptyText}
      </div>
    )
  }

  return (
    <>
      <div className="grid gap-3 md:hidden">
        {items.map((item) => (
          <FileMobileItem
            key={item.filename}
            projectId={projectId}
            item={item}
            copied={copiedFilename === item.filename}
            loadingEdit={loadingFilename === item.filename}
            disableEdit={loadingFilename !== null}
            onCopy={handleCopy}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        ))}
      </div>
      <div className="hidden overflow-hidden rounded-lg border md:block">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="w-[88px] pl-4">类型</TableHead>
              <TableHead>文件名</TableHead>
              <TableHead>公开 URL</TableHead>
              <TableHead className="w-[96px]">大小</TableHead>
              <TableHead className="w-[148px]">更新时间</TableHead>
              <TableHead className="w-[200px] pr-4 text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((item) => {
              const ext = extOf(item.filename)
              const url = `/${projectId}/${item.filename}`
              const copied = copiedFilename === item.filename
              const loadingEdit = loadingFilename === item.filename
              return (
                <TableRow key={item.filename}>
                  <TableCell className="pl-4">
                    <Badge
                      variant={EXT_VARIANT[ext] ?? 'outline'}
                      className="uppercase"
                    >
                      {ext}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-mono text-sm">
                    {item.filename}
                  </TableCell>
                  <TableCell>
                    <a
                      href={url}
                      target="_blank"
                      rel="noreferrer"
                      className="font-mono text-xs text-primary hover:underline"
                    >
                      {url}
                    </a>
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {formatSize(item.size)}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {formatUpdatedAt(item.updatedAt)}
                  </TableCell>
                  <TableCell className="pr-4 text-right">
                    <div className="flex justify-end gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        title="复制完整 URL"
                        aria-label={`复制 ${url} 完整地址`}
                        onClick={() => void handleCopy(item.filename, url)}
                      >
                        {copied ? (
                          <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Copy className="h-4 w-4" />
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        title="打开"
                        aria-label={`打开 ${url}`}
                        onClick={() => window.open(url, '_blank')}
                      >
                        <ExternalLink className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        title="编辑"
                        aria-label={`编辑 ${item.filename}`}
                        disabled={loadingFilename !== null}
                        onClick={() => onEdit(item)}
                      >
                        {loadingEdit ? (
                          <Loader2 className="h-4 w-4 animate-spin" />
                        ) : (
                          <Pencil className="h-4 w-4" />
                        )}
                      </Button>
                      <DeleteFileButton item={item} url={url} onDelete={onDelete} />
                    </div>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
    </>
  )
}

function FileMobileItem({
  projectId,
  item,
  copied,
  loadingEdit,
  disableEdit,
  onCopy,
  onEdit,
  onDelete,
}: {
  projectId: string
  item: FileItem
  copied: boolean
  loadingEdit: boolean
  disableEdit: boolean
  onCopy: (filename: string, url: string) => Promise<void>
  onEdit: (item: FileItem) => void
  onDelete: (item: FileItem) => void
}) {
  const ext = extOf(item.filename)
  const url = `/${projectId}/${item.filename}`

  return (
    <div className="rounded-xl border bg-card p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={EXT_VARIANT[ext] ?? 'outline'} className="uppercase">
              {ext}
            </Badge>
            {typeof item.size === 'number' && (
              <span className="font-mono text-xs text-muted-foreground">
                {formatSize(item.size)}
              </span>
            )}
            {typeof item.updatedAt === 'number' && (
              <span className="font-mono text-xs text-muted-foreground">
                {formatUpdatedAt(item.updatedAt)}
              </span>
            )}
          </div>
          <p className="break-all font-mono text-sm">{item.filename}</p>
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="block break-all font-mono text-xs text-primary hover:underline"
          >
            {url}
          </a>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Button
          variant="outline"
          size="sm"
          onClick={() => void onCopy(item.filename, url)}
        >
          {copied ? (
            <Check className="mr-1.5 h-4 w-4 text-emerald-600 dark:text-emerald-400" />
          ) : (
            <Copy className="mr-1.5 h-4 w-4" />
          )}
          {copied ? '已复制' : '复制 URL'}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => window.open(url, '_blank')}
        >
          <ExternalLink className="mr-1.5 h-4 w-4" />
          打开
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={disableEdit}
          onClick={() => onEdit(item)}
        >
          {loadingEdit ? (
            <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
          ) : (
            <Pencil className="mr-1.5 h-4 w-4" />
          )}
          编辑
        </Button>
        <DeleteFileButton item={item} url={url} onDelete={onDelete} />
      </div>
    </div>
  )
}

function DeleteFileButton({
  item,
  url,
  onDelete,
}: {
  item: FileItem
  url: string
  onDelete: (item: FileItem) => void
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          title="删除"
          aria-label={`删除 ${item.filename}`}
          className="text-destructive hover:text-destructive md:h-9 md:w-9 md:border-0 md:bg-transparent md:px-0 md:shadow-none md:hover:bg-accent"
        >
          <Trash2 className="mr-1.5 h-4 w-4 md:mr-0" />
          <span className="md:sr-only">删除</span>
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>确认删除？</AlertDialogTitle>
          <AlertDialogDescription>
            将永久删除文件 <span className="font-mono">{url}</span>，此操作不可撤销。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => onDelete(item)}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            删除
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
