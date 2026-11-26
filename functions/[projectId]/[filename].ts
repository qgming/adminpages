// 公开读取：/<projectId>/<filename>
// projectId 必须是合法项目 ID；filename 必须含 .json/.md/.html 扩展名
//
// 性能优化：
//   - 边缘 Cache API（caches.default）优先命中，节省免费版 KV 每日 10 万次读配额
//   - 未命中时仅 1 次 KV getWithMetadata 读，同时拿到内容与 ETag，支持 If-None-Match → 304
//   - 后台写入/删除/重命名/改 ID/导入时主动 purgePublicCache 失效边缘缓存
// 安全加固：
//   - 所有文件附带 X-Content-Type-Options: nosniff
//   - .html 附带 CSP sandbox（无 allow-same-origin）+ Referrer-Policy: no-referrer，
//     使托管 HTML 处于独立 opaque origin，无法访问主站 Cookie / localStorage / /admin-api
// CORS：
//   - .json 与 .md 允许跨域 GET, HEAD, OPTIONS；.html 不附加 CORS 头
import type { Env, FileExt, FileKvMeta } from '../_types'
import {
  buildPublicCacheKey,
  computeEtag,
  contentTypeOf,
  fileKey,
  isValidProjectId,
  parseFilename,
  requireKvBinding,
} from '../_utils'

// 全局 CORS 配置：写死代码里，所有项目共享
// 改为 false 即关闭跨域；若需白名单，请改成接受 Origin 校验的实现
const GLOBAL_CORS_ALLOW_ALL = true

const PUBLIC_CACHE_CONTROL = 'public, max-age=60, s-maxage=300'
const HTML_SANDBOX_CSP =
  'sandbox allow-scripts allow-forms allow-popups allow-modals'

function supportsCors(ext: FileExt): boolean {
  return ext === 'json' || ext === 'md'
}

function applyPublicCorsHeaders(headers: Headers): void {
  if (!GLOBAL_CORS_ALLOW_ALL) return
  headers.set('Access-Control-Allow-Origin', '*')
  headers.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS')
  headers.set('Access-Control-Allow-Headers', 'Content-Type, If-None-Match')
}

function buildPublicHeaders(ext: FileExt, etag: string): Headers {
  const headers = new Headers({
    'Content-Type': contentTypeOf(ext),
    'Cache-Control': PUBLIC_CACHE_CONTROL,
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
  })
  if (supportsCors(ext)) {
    applyPublicCorsHeaders(headers)
  }
  if (ext === 'html') {
    headers.set('Content-Security-Policy', HTML_SANDBOX_CSP)
    headers.set('Referrer-Policy', 'no-referrer')
  }
  return headers
}

// 解析 If-None-Match 并按弱等价比较（支持多个逗号分隔 tag 与 *）
function isEtagMatched(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false
  const normalize = (tag: string): string => tag.trim().replace(/^W\//i, '')
  const target = normalize(etag)
  const candidates = ifNoneMatch.split(',')
  for (const raw of candidates) {
    const trimmed = raw.trim()
    if (trimmed === '*') return true
    if (normalize(trimmed) === target) return true
  }
  return false
}

function buildNotModifiedResponse(ext: FileExt, etag: string): Response {
  const headers = new Headers({
    ETag: etag,
    'Cache-Control': PUBLIC_CACHE_CONTROL,
    'X-Content-Type-Options': 'nosniff',
  })
  if (supportsCors(ext)) {
    applyPublicCorsHeaders(headers)
  }
  if (ext === 'html') {
    headers.set('Content-Security-Policy', HTML_SANDBOX_CSP)
    headers.set('Referrer-Policy', 'no-referrer')
  }
  return new Response(null, { status: 304, headers })
}

function getDefaultCache(): Cache | null {
  try {
    const c = (caches as unknown as { default?: Cache })?.default
    return c ?? null
  } catch {
    return null
  }
}

function resolveParams(params: Record<string, string | string[] | undefined>): {
  projectId: string | undefined
  filename: string | undefined
} {
  const rawId = params.projectId
  const rawFilename = params.filename
  return {
    projectId: Array.isArray(rawId) ? rawId[0] : rawId,
    filename: Array.isArray(rawFilename) ? rawFilename[0] : rawFilename,
  }
}

// 解析参数；非法参数交给静态资源（next）兜底
async function resolveValidPath(
  ctx: EventContext<Env, string, unknown>,
): Promise<
  | {
      projectId: string
      parsed: { basename: string; ext: FileExt; full: string }
    }
  | Response
> {
  const { params, next } = ctx
  const { projectId, filename } = resolveParams(params)
  if (!isValidProjectId(projectId)) {
    return await next()
  }
  const parsed = parseFilename(filename)
  if (!parsed) {
    return await next()
  }
  return { projectId, parsed }
}

async function handlePublicRead(
  ctx: EventContext<Env, string, unknown>,
  isHead: boolean,
): Promise<Response> {
  const { request, env } = ctx
  const kvMissing = requireKvBinding(env)
  if (kvMissing) return kvMissing

  const resolved = await resolveValidPath(ctx)
  if (resolved instanceof Response) return resolved
  const { projectId, parsed } = resolved

  const ifNoneMatch = request.headers.get('If-None-Match')
  const cache = getDefaultCache()
  const cacheKey = buildPublicCacheKey(request, projectId, parsed.full)

  // 1. 优先尝试边缘缓存命中
  if (cache) {
    try {
      const cached = await cache.match(cacheKey)
      if (cached) {
        const cachedEtag = cached.headers.get('ETag')
        if (cachedEtag && isEtagMatched(ifNoneMatch, cachedEtag)) {
          return buildNotModifiedResponse(parsed.ext, cachedEtag)
        }
        if (isHead) {
          return new Response(null, {
            status: cached.status,
            headers: new Headers(cached.headers),
          })
        }
        return cached
      }
    } catch {
      // 本地 dev 或缓存异常时降级直读 KV
    }
  }

  // 2. 缓存未命中：仅 1 次 KV getWithMetadata 读
  const { value: content, metadata } =
    await env.KV_BINDING.getWithMetadata<FileKvMeta>(
      fileKey(projectId, parsed.full),
      'text',
    )
  if (content === null) {
    return new Response('Not Found', { status: 404 })
  }

  const etag =
    metadata && typeof metadata.etag === 'string' && metadata.etag
      ? metadata.etag
      : await computeEtag(content)

  const headers = buildPublicHeaders(parsed.ext, etag)

  // 写入边缘缓存（仅缓存 200 GET 响应，避免写入 304）
  if (cache) {
    const cacheableResponse = new Response(content, { status: 200, headers })
    try {
      ctx.waitUntil(
        cache.put(cacheKey, cacheableResponse.clone()).catch(() => undefined),
      )
    } catch {
      // 忽略本地无 waitUntil 异常
    }
  }

  if (isEtagMatched(ifNoneMatch, etag)) {
    return buildNotModifiedResponse(parsed.ext, etag)
  }

  if (isHead) {
    return new Response(null, { status: 200, headers })
  }
  return new Response(content, { status: 200, headers })
}

export const onRequestGet: PagesFunction<Env> = async (ctx) => {
  return handlePublicRead(ctx, false)
}

export const onRequestHead: PagesFunction<Env> = async (ctx) => {
  return handlePublicRead(ctx, true)
}

export const onRequestOptions: PagesFunction<Env> = async (ctx) => {
  const { env } = ctx
  const kvMissing = requireKvBinding(env)
  if (kvMissing) return kvMissing

  // OPTIONS 预检：完全不查 KV，用全局配置直接响应
  const resolved = await resolveValidPath(ctx)
  if (resolved instanceof Response) return resolved
  const { parsed } = resolved

  if (!supportsCors(parsed.ext)) {
    return new Response(null, { status: 204 })
  }

  const headers = new Headers({ 'Cache-Control': PUBLIC_CACHE_CONTROL })
  applyPublicCorsHeaders(headers)
  return new Response(null, { status: 204, headers })
}
