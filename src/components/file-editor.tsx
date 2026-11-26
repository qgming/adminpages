// 新建 / 编辑文件表单：选择类型、填写文件名和内容
// - CodeMirror 6 语法高亮 / 行号 / 代码折叠
// - Markdown 与 HTML 均支持桌面分屏 / 移动端 Tab 实时预览（按 matchMedia 单实例挂载）
// - 支持 Ctrl+S/Cmd+S 保存、未保存变更保护、编辑态重命名、本地文件导入/拖拽
import {
  lazy,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
} from 'react'
import {
  Save,
  X,
  FilePlus2,
  FileEdit,
  Eye,
  EyeOff,
  Wand2,
  Upload,
} from 'lucide-react'
import { toast } from 'sonner'
import type { FileItem, FileExt, SaveFileRequest } from '@/types'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { cn } from '@/lib/utils'

// 懒加载 CodeMirror 与 Markdown 预览，避免首屏拉胖 bundle
const CodeEditor = lazy(() =>
  import('@/components/code-editor').then((m) => ({ default: m.CodeEditor })),
)
const MarkdownPreview = lazy(() =>
  import('@/components/markdown-preview').then((m) => ({
    default: m.MarkdownPreview,
  })),
)

interface Props {
  // 编辑模式：传入需编辑的文件 + 当前内容；新建模式：传 null
  editing: { item: FileItem; content: string } | null
  saving: boolean
  // 用于保存新建文件成功后重置表单
  resetSeed?: number
  onSave: (req: SaveFileRequest) => void
  onCancel: () => void
  onDirtyChange?: (dirty: boolean) => void
}

const BASENAME_RE = /^[a-zA-Z0-9_-]{1,64}$/
const DEFAULT_FILE_EXT: FileExt = 'json'
const FILE_EXT_OPTIONS: FileExt[] = ['json', 'md', 'html']

function splitFilename(filename: string): { basename: string; ext: FileExt } {
  const match = /^([a-zA-Z0-9_-]{1,64})\.(json|md|html)$/.exec(filename)
  if (!match) return { basename: filename, ext: DEFAULT_FILE_EXT }
  return { basename: match[1], ext: match[2] as FileExt }
}

function parseLocalFilename(name: string): {
  basename: string
  ext: FileExt
} | null {
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return null
  const rawExt = name.slice(dot + 1).toLowerCase()
  if (rawExt !== 'json' && rawExt !== 'md' && rawExt !== 'html') return null
  const cleaned = name
    .slice(0, dot)
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
  return { basename: cleaned, ext: rawExt }
}

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(min-width: 768px)').matches
      : true,
  )

  useEffect(() => {
    const mql = window.matchMedia('(min-width: 768px)')
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches)
    mql.addEventListener('change', onChange)
    return () => mql.removeEventListener('change', onChange)
  }, [])

  return isDesktop
}

export function FileEditor({
  editing,
  saving,
  resetSeed = 0,
  onSave,
  onCancel,
  onDirtyChange,
}: Props) {
  const formKey = editing
    ? `edit:${editing.item.filename}:${resetSeed}`
    : `new:${resetSeed}`
  const initialFilename = editing?.item.filename ?? ''
  const initialContent = editing?.content ?? ''

  return (
    <FileEditorForm
      key={formKey}
      initialFilename={initialFilename}
      initialContent={initialContent}
      isEditMode={editing !== null}
      saving={saving}
      onSave={onSave}
      onCancel={onCancel}
      onDirtyChange={onDirtyChange}
    />
  )
}

interface FormProps {
  initialFilename: string
  initialContent: string
  isEditMode: boolean
  saving: boolean
  onSave: Props['onSave']
  onCancel: Props['onCancel']
  onDirtyChange?: (dirty: boolean) => void
}

function HtmlPreview({ content }: { content: string }) {
  const deferredContent = useDeferredValue(content)
  return (
    <iframe
      sandbox=""
      srcDoc={deferredContent}
      title="HTML 预览"
      className="h-full w-full bg-white"
    />
  )
}

function FileEditorForm({
  initialFilename,
  initialContent,
  isEditMode,
  saving,
  onSave,
  onCancel,
  onDirtyChange,
}: FormProps) {
  const initialFile = splitFilename(initialFilename)
  const [basename, setBasename] = useState(initialFile.basename)
  const [fileExt, setFileExt] = useState<FileExt>(initialFile.ext)
  const [content, setContent] = useState(initialContent)
  const [previewVisible, setPreviewVisible] = useState(true)
  const [mobileTab, setMobileTab] = useState<'edit' | 'preview'>('edit')
  const [dragging, setDragging] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const isDesktop = useIsDesktop()

  const filename = `${basename}.${fileExt}`
  const basenameValid = BASENAME_RE.test(basename)
  const isMarkdown = fileExt === 'md'
  const isHtml = fileExt === 'html'
  const isJson = fileExt === 'json'
  const supportsPreview = isMarkdown || isHtml

  // JSON 仍需非空合法 JSON；.md / .html 允许保存空文件
  const contentReady = isJson ? content.trim().length > 0 : true
  const canSave = !saving && basenameValid && contentReady

  const isDirty = isEditMode
    ? filename !== initialFilename || content !== initialContent
    : basename.length > 0 || content.length > 0

  useEffect(() => {
    onDirtyChange?.(isDirty)
  }, [isDirty, onDirtyChange])

  useEffect(() => {
    return () => {
      onDirtyChange?.(false)
    }
  }, [onDirtyChange])

  // 页面关闭/刷新时拦截未保存变更
  useEffect(() => {
    if (!isDirty) return
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [isDirty])

  const handleSave = useCallback(() => {
    if (!canSave) return
    if (isJson) {
      try {
        JSON.parse(content)
      } catch (e) {
        toast.error(`JSON 格式错误: ${(e as Error).message}`)
        return
      }
    }
    const req: SaveFileRequest = { filename, content }
    if (isEditMode && filename !== initialFilename) {
      req.renameFrom = initialFilename
    }
    onSave(req)
  }, [canSave, isJson, content, filename, isEditMode, initialFilename, onSave])

  // Ctrl+S / Cmd+S 快捷键保存
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        handleSave()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleSave])

  // JSON 一键格式化（解析失败时提示具体错误）
  const handleFormatJson = () => {
    try {
      setContent(JSON.stringify(JSON.parse(content), null, 2))
      toast.success('JSON 已格式化')
    } catch (e) {
      toast.error(`JSON 格式错误: ${(e as Error).message}`)
    }
  }

  // 从本地文件导入内容（新建态自动同步类型和文件名；编辑态仅填入内容）
  const applyLocalFile = async (file: File) => {
    const parsed = parseLocalFilename(file.name)
    if (!parsed) {
      toast.error('仅支持导入 .json / .md / .html 文件')
      return
    }
    try {
      const text = await file.text()
      if (!isEditMode) {
        setFileExt(parsed.ext)
        if (parsed.basename) setBasename(parsed.basename)
      } else if (parsed.ext !== fileExt) {
        toast.warning(`已导入内容（原文件为 .${parsed.ext}，当前编辑 .${fileExt}）`)
      }
      setContent(text)
      toast.success(`已导入本地文件 ${file.name}`)
    } catch (e) {
      toast.error(`读取文件失败: ${(e as Error).message}`)
    }
  }

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (file) void applyLocalFile(file)
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    if (!dragging) setDragging(true)
  }

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
    setDragging(false)
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setDragging(false)
    const file = e.dataTransfer.files?.[0]
    if (file) void applyLocalFile(file)
  }

  const editorHeight = isDesktop ? 400 : 360

  const editorFallback = (
    <div
      className="flex items-center justify-center rounded-md border bg-muted/30 text-sm text-muted-foreground"
      style={{ height: editorHeight }}
    >
      加载编辑器中…
    </div>
  )

  const previewNode = (
    <div className="overflow-hidden rounded-md border bg-background">
      <div className="overflow-auto" style={{ height: editorHeight }}>
        {isMarkdown ? (
          <Suspense
            fallback={
              <div className="p-4 text-sm text-muted-foreground">加载预览…</div>
            }
          >
            <MarkdownPreview content={content} />
          </Suspense>
        ) : (
          <HtmlPreview content={content} />
        )}
      </div>
    </div>
  )

  const editorNode = (
    <Suspense fallback={editorFallback}>
      <CodeEditor
        value={content}
        onChange={setContent}
        language={fileExt}
        height={editorHeight}
      />
    </Suspense>
  )

  return (
    <Card
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(dragging && 'ring-2 ring-primary ring-offset-2')}
    >
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          {isEditMode ? (
            <>
              <FileEdit className="h-5 w-5 text-primary" />
              编辑文件
            </>
          ) : (
            <>
              <FilePlus2 className="h-5 w-5 text-primary" />
              新建文件
            </>
          )}
          {isDirty && (
            <Badge
              variant="outline"
              className="gap-1.5 border-amber-500/40 bg-amber-500/10 text-xs font-normal text-amber-700 dark:text-amber-400"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
              未保存
            </Badge>
          )}
        </CardTitle>
        <CardDescription>
          文件名需包含扩展名，仅支持 <code>.json</code> / <code>.md</code> /{' '}
          <code>.html</code>。支持拖入本地文件或按 <kbd>Ctrl+S</kbd> /{' '}
          <kbd>⌘S</kbd> 快捷保存。
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-2">
          <div className="grid grid-cols-[7rem_minmax(0,1fr)] gap-2">
            <div className="space-y-2">
              <Label htmlFor="file-type">类型</Label>
              <Select
                value={fileExt}
                onValueChange={(value) => setFileExt(value as FileExt)}
                disabled={isEditMode}
              >
                <SelectTrigger
                  id="file-type"
                  className="h-10 w-full sm:h-8"
                  aria-label="文件类型"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {FILE_EXT_OPTIONS.map((ext) => (
                    <SelectItem key={ext} value={ext}>
                      .{ext}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-0 space-y-2">
              <Label htmlFor="file-name">
                文件名{isEditMode ? '（可重命名）' : ''}
              </Label>
              <Input
                id="file-name"
                placeholder="例如 config / readme / index"
                value={basename}
                onChange={(e) => setBasename(e.target.value)}
                aria-invalid={basename.length > 0 && !basenameValid}
                spellCheck={false}
                autoComplete="off"
                className="font-mono"
              />
            </div>
          </div>
          <p className="break-all text-xs text-muted-foreground">
            完整路径名：<code>{filename}</code>
            {isEditMode && filename !== initialFilename && (
              <span className="ml-2 text-amber-600 dark:text-amber-400">
                （保存后将从 <code>{initialFilename}</code> 重命名）
              </span>
            )}
          </p>
          {basename.length > 0 && !basenameValid && (
            <p className="text-xs text-destructive">
              文件名只允许字母、数字、下划线、连字符（1-64 位）
            </p>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label>内容</Label>
            <div className="flex flex-wrap gap-1.5">
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.md,.html,application/json,text/markdown,text/html"
                className="hidden"
                onChange={handleFileInputChange}
              />
              <Button
                variant="ghost"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                title="从本地导入文件"
                type="button"
              >
                <Upload className="mr-1.5 h-3.5 w-3.5" />
                从本地导入
              </Button>
              {isJson && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleFormatJson}
                  title="格式化 JSON"
                  type="button"
                >
                  <Wand2 className="mr-1.5 h-3.5 w-3.5" />
                  格式化
                </Button>
              )}
              {supportsPreview && isDesktop && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setPreviewVisible((v) => !v)}
                  title="切换预览（桌面分屏）"
                  type="button"
                >
                  {previewVisible ? (
                    <>
                      <EyeOff className="mr-1.5 h-3.5 w-3.5" />
                      隐藏预览
                    </>
                  ) : (
                    <>
                      <Eye className="mr-1.5 h-3.5 w-3.5" />
                      显示预览
                    </>
                  )}
                </Button>
              )}
            </div>
          </div>

          {supportsPreview ? (
            isDesktop ? (
              <div
                className={cn(
                  'grid gap-3',
                  previewVisible ? 'grid-cols-2' : 'grid-cols-1',
                )}
              >
                {editorNode}
                {previewVisible && previewNode}
              </div>
            ) : (
              <>
                <div className="flex rounded-md border bg-muted/30 p-0.5">
                  <button
                    type="button"
                    className={cn(
                      'flex-1 rounded px-3 py-1.5 text-xs font-medium transition-colors',
                      mobileTab === 'edit'
                        ? 'bg-background shadow-sm'
                        : 'text-muted-foreground',
                    )}
                    onClick={() => setMobileTab('edit')}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    className={cn(
                      'flex-1 rounded px-3 py-1.5 text-xs font-medium transition-colors',
                      mobileTab === 'preview'
                        ? 'bg-background shadow-sm'
                        : 'text-muted-foreground',
                    )}
                    onClick={() => setMobileTab('preview')}
                  >
                    预览
                  </button>
                </div>
                {mobileTab === 'edit' ? editorNode : previewNode}
              </>
            )
          ) : (
            editorNode
          )}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            onClick={handleSave}
            disabled={!canSave}
            className="w-full sm:w-auto"
          >
            <Save className="mr-2 h-4 w-4" />
            {saving ? '保存中…' : '保存'}
          </Button>
          {isEditMode && (
            <Button
              variant="ghost"
              onClick={onCancel}
              disabled={saving}
              className="w-full sm:w-auto"
            >
              <X className="mr-2 h-4 w-4" />
              取消
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
