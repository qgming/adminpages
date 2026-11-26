// 首页：菟丝品牌 + 大标题（打字机循环）+ 数据流示意
// 桌面：水平布局（左卡 -> 中心服务 -> 右卡）
// 移动：纵向布局（顶部来源卡 -> 中心服务 -> 底部 URL 卡），卡片更小
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  FileJson,
  FileText,
  FileCode,
  ShieldCheck,
  Zap,
  Globe,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { ThemeToggle } from '@/components/theme-toggle'
import { Logo } from '@/components/logo'
import { GithubIcon } from '@/components/github-icon'

// 大标题文案（用打字机逐字循环显示）
const HERO_TITLE = '菟丝 · 动态文件托管'
// 每个字符出现的间隔（ms）
const TYPE_INTERVAL = 140
// 完整显示后的停留时间（ms）
const HOLD_AFTER_FULL = 1500
// 清空后到下一轮开始的间隔（ms）
const HOLD_BEFORE_RESTART = 1000

// 三种文件类型
interface FlowRow {
  label: string
  icon: LucideIcon
  // URL 拆分：路径前缀（小字） + 文件名（大字）
  urlPrefix: string
  urlFile: string
  // 光点动画的相位延迟（s），错开形成持续传输感
  leftDelay: string
  rightDelay: string
}

const FLOW_ROWS: FlowRow[] = [
  {
    label: 'JSON',
    icon: FileJson,
    urlPrefix: '/blog/',
    urlFile: 'post.json',
    leftDelay: '0s',
    rightDelay: '1.2s',
  },
  {
    label: 'Markdown',
    icon: FileText,
    urlPrefix: '/blog/',
    urlFile: 'post.md',
    leftDelay: '0.8s',
    rightDelay: '0.4s',
  },
  {
    label: 'HTML',
    icon: FileCode,
    urlPrefix: '/blog/',
    urlFile: 'post.html',
    leftDelay: '1.6s',
    rightDelay: '2.0s',
  },
]

// 布局参数：桌面（水平）与移动（纵向）两套
interface Layout {
  // 'h' = 水平流向（左→中→右），'v' = 纵向流向（上→中→下）
  direction: 'h' | 'v'
  card: number // 卡片边长
  center: number // 中心圆直径
  // 水平布局：卡片到中心圆的水平间隙、卡片间纵向间距
  // 纵向布局：卡片到中心圆的纵向间距、卡片间横向间距
  mainGap: number
  crossGap: number
  logoSize: number
  iconSize: number // 来源卡图标 px
  labelClass: string // 来源卡文字 class
  prefixClass: string // URL 前缀 class
  fileClass: string // URL 文件名 class
}

const LAYOUT_DESKTOP: Layout = {
  direction: 'h',
  card: 112,
  center: 132,
  mainGap: 160,
  crossGap: 40,
  logoSize: 56,
  iconSize: 32,
  labelClass: 'text-base font-medium',
  prefixClass: 'text-xs text-muted-foreground',
  fileClass: 'break-all text-center text-sm font-medium',
}

const LAYOUT_MOBILE: Layout = {
  direction: 'v',
  card: 84,
  center: 104,
  mainGap: 72,
  crossGap: 12,
  logoSize: 44,
  iconSize: 24,
  labelClass: 'text-xs font-medium',
  prefixClass: 'text-[10px] text-muted-foreground',
  fileClass: 'break-all text-center text-[11px] font-medium leading-tight',
}

// 根据布局计算舞台尺寸与三组锚点
function computeGeometry(L: Layout) {
  if (L.direction === 'h') {
    const stageW = L.card * 2 + L.mainGap * 2 + L.center
    const stageH = L.card * 3 + L.crossGap * 2
    const cx = stageW / 2
    const cy = stageH / 2
    // 每行卡片中心 Y
    const rowCenters = [
      L.card / 2,
      L.card + L.crossGap + L.card / 2,
      (L.card + L.crossGap) * 2 + L.card / 2,
    ]
    return {
      stageW,
      stageH,
      cx,
      cy,
      r: L.center / 2,
      // 来源卡左上角
      sourcePos: rowCenters.map((y) => ({ x: 0, y: y - L.card / 2 })),
      // URL 卡左上角
      targetPos: rowCenters.map((y) => ({
        x: stageW - L.card,
        y: y - L.card / 2,
      })),
      // 来源卡 → 中心圆 起点（卡片右沿中点）
      sourceAnchor: rowCenters.map((y) => ({ x: L.card, y })),
      // 中心圆 → URL 卡 终点（卡片左沿中点）
      targetAnchor: rowCenters.map((y) => ({ x: stageW - L.card, y })),
    }
  }
  // 纵向布局
  const stageW = L.card * 3 + L.crossGap * 2
  const stageH = L.card * 2 + L.mainGap * 2 + L.center
  const cx = stageW / 2
  const cy = stageH / 2
  // 每列卡片中心 X
  const colCenters = [
    L.card / 2,
    L.card + L.crossGap + L.card / 2,
    (L.card + L.crossGap) * 2 + L.card / 2,
  ]
  return {
    stageW,
    stageH,
    cx,
    cy,
    r: L.center / 2,
    sourcePos: colCenters.map((x) => ({ x: x - L.card / 2, y: 0 })),
    targetPos: colCenters.map((x) => ({
      x: x - L.card / 2,
      y: stageH - L.card,
    })),
    // 来源卡 → 中心圆 起点（卡片底沿中点）
    sourceAnchor: colCenters.map((x) => ({ x, y: L.card })),
    // 中心圆 → URL 卡 终点（卡片顶沿中点）
    targetAnchor: colCenters.map((x) => ({ x, y: stageH - L.card })),
  }
}

// 用 Array.from 安全切分多字节字符（模块级常量，避免每次渲染重建）
const HERO_TITLE_CHARS = Array.from(HERO_TITLE)

// 独立打字机标题组件：隔离 140ms 定时重渲染，不影响下方 SVG 数据流舞台
function HeroTypewriterTitle() {
  // 已显示的字符数；-1 表示已清空、等待下一轮开始
  const [shown, setShown] = useState(0)

  useEffect(() => {
    if (shown < 0) {
      const t = setTimeout(() => setShown(0), HOLD_BEFORE_RESTART)
      return () => clearTimeout(t)
    }
    if (shown < HERO_TITLE_CHARS.length) {
      const t = setTimeout(() => setShown((n) => n + 1), TYPE_INTERVAL)
      return () => clearTimeout(t)
    }
    const t = setTimeout(() => setShown(-1), HOLD_AFTER_FULL)
    return () => clearTimeout(t)
  }, [shown])

  return (
    <h1 className="min-h-[1em] text-3xl font-bold leading-tight tracking-tight sm:text-5xl md:text-7xl">
      <span aria-label={HERO_TITLE}>
        {HERO_TITLE_CHARS.slice(0, Math.max(shown, 0)).join('')}
        <span className="typewriter-caret text-primary" aria-hidden="true">
          丨
        </span>
      </span>
    </h1>
  )
}

export function HomePage() {
  // 是否移动端布局（<768px）
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(max-width: 767px)').matches
      : false,
  )

  useEffect(() => {
    const mql = window.matchMedia('(max-width: 767px)')
    const update = (e: MediaQueryListEvent) => setIsMobile(e.matches)
    mql.addEventListener('change', update)
    return () => mql.removeEventListener('change', update)
  }, [])

  const L = isMobile ? LAYOUT_MOBILE : LAYOUT_DESKTOP
  const G = useMemo(() => computeGeometry(L), [L])

  return (
    <div className="relative flex min-h-dvh flex-col overflow-x-clip bg-background bg-hero-grid">
      {/* 顶部柔和径向高光 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[420px] bg-[radial-gradient(ellipse_60%_50%_at_50%_0%,oklch(0.626_0.18_142_/_12%),transparent_70%)] dark:bg-[radial-gradient(ellipse_60%_50%_at_50%_0%,oklch(0.72_0.18_142_/_14%),transparent_70%)]"
      />

      <header className="sticky top-0 z-30 border-b border-border/60 bg-background/80 backdrop-blur-md">
        <div className="container flex h-14 items-center justify-between">
          <Link
            to="/"
            className="flex items-center gap-2.5 text-primary transition-opacity hover:opacity-85"
          >
            <Logo size={22} />
            <span className="font-semibold tracking-tight text-foreground">
              菟丝
            </span>
            <span className="hidden rounded-full border border-border/80 bg-card/80 px-2 py-0.5 font-mono text-[10px] font-medium text-muted-foreground sm:inline-block">
              Tusi
            </span>
          </Link>
          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="icon"
              asChild
              title="GitHub 仓库"
              aria-label="打开 GitHub 仓库"
            >
              <a
                href="https://github.com/qgming/adminpages"
                target="_blank"
                rel="noreferrer"
              >
                <GithubIcon className="h-4 w-4" />
              </a>
            </Button>
            <ThemeToggle />
            <Button asChild size="sm" className="ml-1 gap-1.5">
              <Link to="/admin">
                <span>进入后台</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </Button>
          </div>
        </div>
      </header>

      <main className="container relative flex-1 pb-12 pt-10 sm:pb-16 sm:pt-20">
        <div className="mx-auto max-w-5xl space-y-12 sm:space-y-16">
          {/* 大标题 + 亮点句
              min-h-[1em] 防止打字机清空瞬间标题高度塌缩、下方内容抖动 */}
          <div className="space-y-5 text-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-primary/20 bg-primary/5 px-3.5 py-1 text-xs font-medium text-primary">
              <span className="h-1.5 w-1.5 rounded-full bg-primary" />
              Cloudflare Pages + Workers KV 免费边缘托管
            </div>
            <HeroTypewriterTitle />
            <p className="mx-auto max-w-2xl text-base text-muted-foreground sm:text-lg">
              让每一份 JSON / Markdown / HTML 都拥有稳定、快速的公开 URL。
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5 rounded-full border bg-card/90 px-3 py-1 shadow-xs">
                <Zap className="h-3.5 w-3.5 text-primary" />
                边缘缓存与 ETag 304
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border bg-card/90 px-3 py-1 shadow-xs">
                <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                HttpOnly 会话 + HTML 沙箱隔离
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border bg-card/90 px-3 py-1 shadow-xs">
                <Globe className="h-3.5 w-3.5 text-primary" />
                JSON / MD 默认跨域直读
              </span>
            </div>
          </div>

          {/* 数据流舞台：根据屏幕宽度切换水平 / 纵向布局 */}
          <div
            className="relative mx-auto"
            style={{ width: G.stageW, height: G.stageH }}
          >
            {/* 来源卡（图标 + 类型名） */}
            {FLOW_ROWS.map(({ label, icon: Icon }, i) => (
              <div
                key={`S-${label}`}
                className="absolute flex flex-col items-center justify-center gap-2 rounded-2xl bg-card/95 text-card-foreground shadow-sm ring-1 ring-foreground/10 backdrop-blur transition-transform duration-200 hover:-translate-y-0.5 hover:ring-primary/40"
                style={{
                  left: G.sourcePos[i].x,
                  top: G.sourcePos[i].y,
                  width: L.card,
                  height: L.card,
                }}
              >
                <Icon
                  className="text-primary"
                  style={{ width: L.iconSize, height: L.iconSize }}
                />
                <span className={L.labelClass}>{label}</span>
              </div>
            ))}

            {/* URL 卡 */}
            {FLOW_ROWS.map(({ label, urlPrefix, urlFile }, i) => (
              <div
                key={`T-${label}`}
                className="absolute flex flex-col items-center justify-center gap-1 rounded-2xl bg-card/95 px-2 text-card-foreground shadow-sm ring-1 ring-foreground/10 backdrop-blur transition-transform duration-200 hover:-translate-y-0.5 hover:ring-primary/40"
                style={{
                  left: G.targetPos[i].x,
                  top: G.targetPos[i].y,
                  width: L.card,
                  height: L.card,
                }}
              >
                <span className={L.prefixClass}>{urlPrefix}</span>
                <code className={L.fileClass}>{urlFile}</code>
              </div>
            ))}

            {/* 中心圆：菟丝边缘服务（仅显示 Logo） */}
            <div
              className="absolute flex items-center justify-center rounded-full bg-card text-primary shadow-md ring-1 ring-primary/25 dark:ring-primary/35"
              style={{
                left: G.cx - G.r,
                top: G.cy - G.r,
                width: L.center,
                height: L.center,
              }}
            >
              <Logo size={L.logoSize} />
            </div>

            {/* 数据流：六条贝塞尔曲线 + 沿线运动的光点 */}
            <svg
              className="pointer-events-none absolute inset-0"
              width={G.stageW}
              height={G.stageH}
              viewBox={`0 0 ${G.stageW} ${G.stageH}`}
              aria-hidden="true"
            >
              {FLOW_ROWS.map(({ label, leftDelay, rightDelay }, i) => {
                // 来源卡锚点 -> 中心圆周（沿连线方向的圆周交点）
                const s = G.sourceAnchor[i]
                const sDx = G.cx - s.x
                const sDy = G.cy - s.y
                const sLen = Math.hypot(sDx, sDy)
                const sxIn = G.cx - (sDx / sLen) * G.r
                const syIn = G.cy - (sDy / sLen) * G.r

                // 中心圆周 -> URL 卡锚点
                const t = G.targetAnchor[i]
                const tDx = t.x - G.cx
                const tDy = t.y - G.cy
                const tLen = Math.hypot(tDx, tDy)
                const txOut = G.cx + (tDx / tLen) * G.r
                const tyOut = G.cy + (tDy / tLen) * G.r

                // 控制点策略：先沿主流向（h: x 轴, v: y 轴）平直伸出，
                // 再向圆心方向收束，呈现 S 形弧度
                let leftPath: string
                let rightPath: string
                if (L.direction === 'h') {
                  const c1x = s.x + (sxIn - s.x) * 0.55
                  const c1y = s.y
                  const c2x = sxIn - (sxIn - s.x) * 0.15
                  const c2y = syIn
                  leftPath = `M ${s.x} ${s.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${sxIn} ${syIn}`

                  const d1x = txOut + (t.x - txOut) * 0.15
                  const d1y = tyOut
                  const d2x = t.x - (t.x - txOut) * 0.55
                  const d2y = t.y
                  rightPath = `M ${txOut} ${tyOut} C ${d1x} ${d1y}, ${d2x} ${d2y}, ${t.x} ${t.y}`
                } else {
                  // 纵向：控制点沿 y 轴延伸
                  const c1x = s.x
                  const c1y = s.y + (syIn - s.y) * 0.55
                  const c2x = sxIn
                  const c2y = syIn - (syIn - s.y) * 0.15
                  leftPath = `M ${s.x} ${s.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${sxIn} ${syIn}`

                  const d1x = txOut
                  const d1y = tyOut + (t.y - tyOut) * 0.15
                  const d2x = t.x
                  const d2y = t.y - (t.y - tyOut) * 0.55
                  rightPath = `M ${txOut} ${tyOut} C ${d1x} ${d1y}, ${d2x} ${d2y}, ${t.x} ${t.y}`
                }

                return (
                  <g key={label}>
                    <path
                      d={leftPath}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.4}
                      className="text-border"
                    />
                    <path
                      d={rightPath}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={1.4}
                      className="text-border"
                    />
                    <circle
                      r={4}
                      fill="currentColor"
                      className="flow-dot text-primary"
                      style={
                        {
                          offsetPath: `path('${leftPath}')`,
                          '--delay': leftDelay,
                        } as React.CSSProperties
                      }
                    />
                    <circle
                      r={4}
                      fill="currentColor"
                      className="flow-dot text-primary"
                      style={
                        {
                          offsetPath: `path('${rightPath}')`,
                          '--delay': rightDelay,
                        } as React.CSSProperties
                      }
                    />
                  </g>
                )
              })}
            </svg>
          </div>
        </div>
      </main>

      <footer className="relative border-t border-border/60 bg-background/60 py-5 backdrop-blur-sm">
        <div className="container flex flex-col items-center justify-between gap-2 text-xs text-muted-foreground sm:flex-row">
          <span>© 2026 qgming · MIT License</span>
          <a
            href="https://github.com/qgming/adminpages"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 transition-colors hover:text-foreground"
          >
            <GithubIcon className="h-3.5 w-3.5" />
            <span>qgming/adminpages</span>
          </a>
        </div>
      </footer>
    </div>
  )
}
