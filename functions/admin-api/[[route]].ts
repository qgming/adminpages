// 管理 API（支持 HttpOnly Session Cookie + Bearer Token 双鉴权）
//
// 无需鉴权路由：
//   GET    /admin-api/auth-status             返回 { setupRequired, authenticated, envManaged }
//   POST   /admin-api/setup                   首次初始化密码（body: { token } 或 { password }），成功签发 Cookie
//   POST   /admin-api/login                   登录（body: { password } 或 { token }），含 IP 限流，成功签发 Cookie
//   POST   /admin-api/logout                  登出，清除 Session Cookie
//
// 需要鉴权路由（Cookie 写操作额外要求 X-Requested-With: tusi-admin）：
//   POST   /admin-api/change-password         修改管理员密码（body: { oldPassword, newPassword }）
//
//   GET    /admin-api/projects                列出全部项目（metadata 优先，消除 N+1）
//   POST   /admin-api/projects                创建项目（body: { id, name }）
//   PUT    /admin-api/projects/<id>           更新项目（body: { name?, newId? }）
//   DELETE /admin-api/projects/<id>           删除项目（连带其下所有文件与边缘缓存）
//
//   GET    /admin-api/files/<id>              列出项目下的文件（含 size/updatedAt）
//   GET    /admin-api/files/<id>/<filename>   直读 KV 文件原文（绕过公开边缘缓存）
//   POST   /admin-api/files/<id>              保存/重命名文件（body: { filename, content, renameFrom? }）
//   DELETE /admin-api/files/<id>              删除文件（body: { filename }）
//
//   GET    /admin-api/export                  导出全部项目与文件快照
//   POST   /admin-api/import                  导入快照（mode: skip | overwrite | replace）
import type {
  CreateProjectRequest,
  DeleteFileRequest,
  Env,
  ExportSnapshot,
  ExportedProject,
  FileItem,
  FileKvMeta,
  ImportMode,
  ImportRequest,
  ImportResult,
  Project,
  ProjectKvMeta,
  SaveFileRequest,
} from '../_types'
import {
  MAX_FILE_BYTES,
  changeAdminPassword,
  computeEtag,
  fileKey,
  fileKeyPrefix,
  getAuthStatus,
  isValidProjectId,
  isValidProjectName,
  jsonResponse,
  loginAdmin,
  logoutAdmin,
  mapWithConcurrency,
  parseFilename,
  projectKey,
  purgePublicCache,
  requireAuth,
  requireKvBinding,
  setupAdminToken,
  utf8ByteLength,
} from '../_utils'

const KV_CONCURRENCY = 8

type AdminContext = EventContext<Env, string, unknown>

// 取出 [[route]] 的所有段
function getSegments(raw: string | string[] | undefined): string[] {
  if (!raw) return []
  return Array.isArray(raw) ? raw : [raw]
}

// 异步调度边缘缓存清理，避免拖慢 API 响应
function scheduleCachePurge(
  ctx: AdminContext,
  targets: { projectId: string; filename: string }[],
): void {
  if (targets.length === 0) return
  const task = mapWithConcurrency(targets, KV_CONCURRENCY, (t) =>
    purgePublicCache(ctx.request, t.projectId, t.filename),
  ).then(() => undefined)
  try {
    ctx.waitUntil(task)
  } catch {
    // 兼容无 waitUntil 的测试环境
  }
}

// 校验并解析 KV metadata 上的项目元信息
function parseProjectMeta(raw: unknown): ProjectKvMeta | null {
  if (!raw || typeof raw !== 'object') return null
  const data = raw as { name?: unknown; createdAt?: unknown }
  if (typeof data.name === 'string' && typeof data.createdAt === 'number') {
    return { name: data.name, createdAt: data.createdAt }
  }
  return null
}

// 校验并解析 KV metadata 上的文件元信息
function parseFileMeta(raw: unknown): Partial<FileKvMeta> {
  if (!raw || typeof raw !== 'object') return {}
  const data = raw as {
    size?: unknown
    updatedAt?: unknown
    etag?: unknown
  }
  const out: Partial<FileKvMeta> = {}
  if (typeof data.size === 'number') out.size = data.size
  if (typeof data.updatedAt === 'number') out.updatedAt = data.updatedAt
  if (typeof data.etag === 'string') out.etag = data.etag
  return out
}

// 项目元信息写入（同时写入 value 与 metadata）
async function putProject(env: Env, project: Project): Promise<void> {
  const metadata: ProjectKvMeta = {
    name: project.name,
    createdAt: project.createdAt,
  }
  await env.KV_BINDING.put(projectKey(project.id), JSON.stringify(project), {
    metadata,
  })
}

// 文件内容写入（计算 size / updatedAt / etag 并存入 metadata）
async function putFileWithMeta(
  env: Env,
  projectId: string,
  filename: string,
  content: string,
  overrideMeta?: Partial<FileKvMeta>,
): Promise<FileKvMeta> {
  const size =
    typeof overrideMeta?.size === 'number'
      ? overrideMeta.size
      : utf8ByteLength(content)
  const updatedAt =
    typeof overrideMeta?.updatedAt === 'number'
      ? overrideMeta.updatedAt
      : Date.now()
  const etag =
    typeof overrideMeta?.etag === 'string'
      ? overrideMeta.etag
      : await computeEtag(content)
  const metadata: FileKvMeta = { size, updatedAt, etag }
  await env.KV_BINDING.put(fileKey(projectId, filename), content, { metadata })
  return metadata
}

// 项目元信息读取
async function readProject(env: Env, id: string): Promise<Project | null> {
  const raw = await env.KV_BINDING.get(projectKey(id))
  if (!raw) return null
  try {
    const data = JSON.parse(raw) as {
      name?: unknown
      createdAt?: unknown
    }
    if (typeof data.name === 'string' && typeof data.createdAt === 'number') {
      return {
        id,
        name: data.name,
        createdAt: data.createdAt,
      }
    }
  } catch {
    // 损坏数据：忽略
  }
  return null
}

// 分页列出全部 proj:* 键（优先读 metadata，历史老数据 fallback 读正文并异步回填 metadata）
async function listAllProjects(ctx: AdminContext): Promise<Project[]> {
  const { env } = ctx
  const projects: Project[] = []
  const legacyIds: string[] = []

  let cursor: string | undefined
  for (;;) {
    const page = await env.KV_BINDING.list<ProjectKvMeta>({
      prefix: 'proj:',
      cursor,
      limit: 1000,
    })
    for (const key of page.keys) {
      const id = key.name.slice('proj:'.length)
      if (!id) continue
      const meta = parseProjectMeta(key.metadata)
      if (meta) {
        projects.push({ id, name: meta.name, createdAt: meta.createdAt })
      } else {
        legacyIds.push(id)
      }
    }
    if (page.list_complete) break
    cursor = page.cursor
  }

  if (legacyIds.length > 0) {
    const legacyProjects = await mapWithConcurrency(
      legacyIds,
      KV_CONCURRENCY,
      async (id) => {
        const proj = await readProject(env, id)
        if (!proj) return null
        // 顺手回填 metadata，后续列表不再产生额外读取
        try {
          ctx.waitUntil(putProject(env, proj).catch(() => undefined))
        } catch {
          // 忽略
        }
        return proj
      },
    )
    for (const proj of legacyProjects) {
      if (proj) projects.push(proj)
    }
  }

  projects.sort((a, b) => b.createdAt - a.createdAt)
  return projects
}

// 分页列出指定前缀的全部键名
async function listKeysByPrefix(
  env: Env,
  prefix: string,
): Promise<{ name: string; metadata?: unknown }[]> {
  const keys: { name: string; metadata?: unknown }[] = []
  let cursor: string | undefined
  for (;;) {
    const page = await env.KV_BINDING.list({
      prefix,
      cursor,
      limit: 1000,
    })
    for (const key of page.keys) {
      keys.push({ name: key.name, metadata: key.metadata })
    }
    if (page.list_complete) break
    cursor = page.cursor
  }
  return keys
}

// ===== projects =====

async function listProjects(ctx: AdminContext): Promise<Response> {
  const projects = await listAllProjects(ctx)
  return jsonResponse({ projects })
}

async function createProject(
  request: Request,
  env: Env,
): Promise<Response> {
  let body: CreateProjectRequest
  try {
    body = (await request.json()) as CreateProjectRequest
  } catch {
    return jsonResponse({ error: '请求体不是合法 JSON' }, 400)
  }
  const { id, name } = body
  if (!isValidProjectId(id)) {
    return jsonResponse(
      {
        error:
          '项目 ID 只允许小写字母、数字、下划线、连字符（首字符必须是字母或数字，1-32 位），且不能是保留字',
      },
      400,
    )
  }
  if (!isValidProjectName(name)) {
    return jsonResponse({ error: '项目名称必须是 1-32 位非空字符' }, 400)
  }

  const existing = await env.KV_BINDING.get(projectKey(id))
  if (existing) {
    return jsonResponse({ error: '项目 ID 已存在' }, 409)
  }

  const project: Project = {
    id,
    name: name.trim(),
    createdAt: Date.now(),
  }
  await putProject(env, project)
  return jsonResponse({ ok: true, project })
}

// 更新项目：支持改名与改 ID
async function updateProject(
  ctx: AdminContext,
  projectId: string,
): Promise<Response> {
  const { request, env } = ctx
  if (!isValidProjectId(projectId)) {
    return jsonResponse({ error: '无效的项目 ID' }, 400)
  }
  const proj = await readProject(env, projectId)
  if (!proj) {
    return jsonResponse({ error: '项目不存在' }, 404)
  }

  let body: { name?: unknown; newId?: unknown }
  try {
    body = (await request.json()) as {
      name?: unknown
      newId?: unknown
    }
  } catch {
    return jsonResponse({ error: '请求体不是合法 JSON' }, 400)
  }

  const nextName =
    typeof body.name === 'string' ? body.name.trim() : proj.name
  const nextId =
    typeof body.newId === 'string' ? body.newId.trim() : projectId

  if (!isValidProjectName(nextName)) {
    return jsonResponse({ error: '项目名称必须是 1-32 位非空字符' }, 400)
  }
  if (!isValidProjectId(nextId)) {
    return jsonResponse(
      {
        error:
          '项目 ID 只允许小写字母、数字、下划线、连字符（首字符必须是字母或数字，1-32 位），且不能是保留字',
      },
      400,
    )
  }

  // 仅改名：直接覆盖即可
  if (nextId === projectId) {
    if (nextName === proj.name) {
      return jsonResponse({ ok: true, project: proj })
    }
    const updated: Project = { ...proj, name: nextName }
    await putProject(env, updated)
    return jsonResponse({ ok: true, project: updated })
  }

  // 改 ID：先校验新 ID 不存在
  const existing = await env.KV_BINDING.get(projectKey(nextId))
  if (existing) {
    return jsonResponse({ error: '目标项目 ID 已存在' }, 409)
  }

  // 列出旧项目下所有文件键
  const prefix = fileKeyPrefix(projectId)
  const oldKeys = await listKeysByPrefix(env, prefix)
  const fileEntries = oldKeys
    .map((k) => ({
      oldKey: k.name,
      filename: k.name.slice(prefix.length),
      meta: parseFileMeta(k.metadata),
    }))
    .filter((entry) => Boolean(entry.filename))

  // 受控并发读取并写入新键（携带完整 metadata）
  const migrated: { oldKey: string; filename: string }[] = []
  await mapWithConcurrency(fileEntries, KV_CONCURRENCY, async (entry) => {
    const content = await env.KV_BINDING.get(entry.oldKey)
    if (content === null) return
    await putFileWithMeta(env, nextId, entry.filename, content, entry.meta)
    migrated.push({ oldKey: entry.oldKey, filename: entry.filename })
  })

  // 写入新 proj 元数据
  const updated: Project = {
    id: nextId,
    name: nextName,
    createdAt: proj.createdAt,
  }
  await putProject(env, updated)

  // 受控并发清理旧文件键，最后删旧 proj 键
  await mapWithConcurrency(migrated, KV_CONCURRENCY, (item) =>
    env.KV_BINDING.delete(item.oldKey),
  )
  await env.KV_BINDING.delete(projectKey(projectId))

  // 清理旧路径与新路径边缘缓存
  const cacheTargets: { projectId: string; filename: string }[] = []
  for (const item of migrated) {
    cacheTargets.push({ projectId, filename: item.filename })
    cacheTargets.push({ projectId: nextId, filename: item.filename })
  }
  scheduleCachePurge(ctx, cacheTargets)

  return jsonResponse({ ok: true, project: updated })
}

async function deleteProject(
  ctx: AdminContext,
  id: string,
): Promise<Response> {
  const { env } = ctx
  if (!isValidProjectId(id)) {
    return jsonResponse({ error: '无效的项目 ID' }, 400)
  }

  const prefix = fileKeyPrefix(id)
  const keys = await listKeysByPrefix(env, prefix)
  const cacheTargets: { projectId: string; filename: string }[] = []

  await mapWithConcurrency(keys, KV_CONCURRENCY, async (k) => {
    const filename = k.name.slice(prefix.length)
    if (filename) cacheTargets.push({ projectId: id, filename })
    await env.KV_BINDING.delete(k.name)
  })

  await env.KV_BINDING.delete(projectKey(id))
  scheduleCachePurge(ctx, cacheTargets)
  return jsonResponse({ ok: true })
}

// ===== files =====

async function listFiles(env: Env, projectId: string): Promise<Response> {
  if (!isValidProjectId(projectId)) {
    return jsonResponse({ error: '无效的项目 ID' }, 400)
  }
  const proj = await readProject(env, projectId)
  if (!proj) {
    return jsonResponse({ error: '项目不存在' }, 404)
  }

  const prefix = fileKeyPrefix(projectId)
  const keys = await listKeysByPrefix(env, prefix)
  const items: FileItem[] = []
  for (const key of keys) {
    const filename = key.name.slice(prefix.length)
    if (!filename) continue
    const meta = parseFileMeta(key.metadata)
    const item: FileItem = { filename }
    if (typeof meta.size === 'number') item.size = meta.size
    if (typeof meta.updatedAt === 'number') item.updatedAt = meta.updatedAt
    items.push(item)
  }
  items.sort((a, b) => a.filename.localeCompare(b.filename))
  return jsonResponse({ project: proj, items })
}

// 直接从 KV 读取单个文件原文（绕过公开边缘缓存，供后台编辑器使用）
async function getFile(
  env: Env,
  projectId: string,
  rawFilename: string,
): Promise<Response> {
  if (!isValidProjectId(projectId)) {
    return jsonResponse({ error: '无效的项目 ID' }, 400)
  }
  const parsed = parseFilename(rawFilename)
  if (!parsed) {
    return jsonResponse({ error: '无效的文件名' }, 400)
  }

  const { value, metadata } = await env.KV_BINDING.getWithMetadata<FileKvMeta>(
    fileKey(projectId, parsed.full),
    'text',
  )
  if (value === null) {
    return jsonResponse({ error: '文件不存在' }, 404)
  }

  const meta = parseFileMeta(metadata)
  const size =
    typeof meta.size === 'number' ? meta.size : utf8ByteLength(value)
  const payload: {
    filename: string
    content: string
    size: number
    updatedAt?: number
  } = {
    filename: parsed.full,
    content: value,
    size,
  }
  if (typeof meta.updatedAt === 'number') {
    payload.updatedAt = meta.updatedAt
  }
  return jsonResponse(payload)
}

async function saveFile(
  ctx: AdminContext,
  projectId: string,
): Promise<Response> {
  const { request, env } = ctx
  if (!isValidProjectId(projectId)) {
    return jsonResponse({ error: '无效的项目 ID' }, 400)
  }
  const proj = await readProject(env, projectId)
  if (!proj) {
    return jsonResponse({ error: '项目不存在' }, 404)
  }

  let body: SaveFileRequest
  try {
    body = (await request.json()) as SaveFileRequest
  } catch {
    return jsonResponse({ error: '请求体不是合法 JSON' }, 400)
  }
  const parsed = parseFilename(body.filename)
  if (!parsed) {
    return jsonResponse(
      {
        error:
          '文件名必须形如 <name>.<json|md|html>，name 仅允许字母、数字、下划线、连字符（1-64 位）',
      },
      400,
    )
  }
  if (typeof body.content !== 'string') {
    return jsonResponse({ error: 'content 必须是字符串' }, 400)
  }

  // 可选重命名校验
  let renameFromFull: string | null = null
  if (body.renameFrom !== undefined && body.renameFrom !== '') {
    const parsedFrom = parseFilename(body.renameFrom)
    if (!parsedFrom) {
      return jsonResponse({ error: '原文件名不合法' }, 400)
    }
    if (parsedFrom.full !== parsed.full) {
      const targetExists = await env.KV_BINDING.get(
        fileKey(projectId, parsed.full),
      )
      if (targetExists !== null) {
        return jsonResponse({ error: '目标文件名已存在' }, 409)
      }
      renameFromFull = parsedFrom.full
    }
  }

  let toStore = body.content
  if (parsed.ext === 'json') {
    try {
      const parsedJson: unknown = JSON.parse(body.content)
      toStore = JSON.stringify(parsedJson, null, 2)
    } catch {
      return jsonResponse({ error: '无效的 JSON 格式' }, 400)
    }
  }

  const size = utf8ByteLength(toStore)
  if (size > MAX_FILE_BYTES) {
    return jsonResponse(
      { error: `文件内容超过上限（最大 ${MAX_FILE_BYTES / (1024 * 1024)} MiB）` },
      413,
    )
  }

  const meta = await putFileWithMeta(env, projectId, parsed.full, toStore, {
    size,
  })

  const cacheTargets: { projectId: string; filename: string }[] = [
    { projectId, filename: parsed.full },
  ]
  if (renameFromFull) {
    await env.KV_BINDING.delete(fileKey(projectId, renameFromFull))
    cacheTargets.push({ projectId, filename: renameFromFull })
  }
  scheduleCachePurge(ctx, cacheTargets)

  return jsonResponse({
    ok: true,
    filename: parsed.full,
    content: toStore,
    size: meta.size,
    updatedAt: meta.updatedAt,
  })
}

async function deleteFile(
  ctx: AdminContext,
  projectId: string,
): Promise<Response> {
  const { request, env } = ctx
  if (!isValidProjectId(projectId)) {
    return jsonResponse({ error: '无效的项目 ID' }, 400)
  }
  let body: DeleteFileRequest
  try {
    body = (await request.json()) as DeleteFileRequest
  } catch {
    return jsonResponse({ error: '请求体不是合法 JSON' }, 400)
  }
  const parsed = parseFilename(body.filename)
  if (!parsed) {
    return jsonResponse({ error: '无效的文件名' }, 400)
  }
  await env.KV_BINDING.delete(fileKey(projectId, parsed.full))
  scheduleCachePurge(ctx, [{ projectId, filename: parsed.full }])
  return jsonResponse({ ok: true })
}

// ===== export / import =====

// 导出全部数据：分页拉取所有项目，并用受控并发读取文件内容
async function exportAll(ctx: AdminContext): Promise<Response> {
  const { env } = ctx
  const projects = await listAllProjects(ctx)
  const exportedProjects: ExportedProject[] = []

  for (const proj of projects) {
    const prefix = fileKeyPrefix(proj.id)
    const fileKeys = await listKeysByPrefix(env, prefix)
    const validEntries = fileKeys
      .map((k) => ({ key: k.name, filename: k.name.slice(prefix.length) }))
      .filter((entry) => Boolean(entry.filename))

    const loaded = await mapWithConcurrency(
      validEntries,
      KV_CONCURRENCY,
      async (entry) => {
        const content = await env.KV_BINDING.get(entry.key)
        return content !== null ? { filename: entry.filename, content } : null
      },
    )

    const files = loaded.filter(
      (f): f is { filename: string; content: string } => f !== null,
    )
    files.sort((a, b) => a.filename.localeCompare(b.filename))

    exportedProjects.push({
      id: proj.id,
      name: proj.name,
      createdAt: proj.createdAt,
      files,
    })
  }

  const snapshot: ExportSnapshot = {
    version: 1,
    exportedAt: Date.now(),
    projects: exportedProjects,
  }
  return jsonResponse(snapshot)
}

// 按前缀清空 KV 中所有键（返回被删除的键名列表，用于后续清理缓存）
async function purgeByPrefix(env: Env, prefix: string): Promise<string[]> {
  const keys = await listKeysByPrefix(env, prefix)
  await mapWithConcurrency(keys, KV_CONCURRENCY, (k) =>
    env.KV_BINDING.delete(k.name),
  )
  return keys.map((k) => k.name)
}

// 解析 file:<projectId>:<filename> 键为缓存清理目标
function parseFileKeyTarget(
  keyName: string,
): { projectId: string; filename: string } | null {
  if (!keyName.startsWith('file:')) return null
  const rest = keyName.slice('file:'.length)
  const sep = rest.indexOf(':')
  if (sep <= 0 || sep === rest.length - 1) return null
  return {
    projectId: rest.slice(0, sep),
    filename: rest.slice(sep + 1),
  }
}

function isValidMode(value: unknown): value is ImportMode {
  return value === 'skip' || value === 'overwrite' || value === 'replace'
}

// 导入数据
async function importAll(ctx: AdminContext): Promise<Response> {
  const { request, env } = ctx
  let body: ImportRequest
  try {
    body = (await request.json()) as ImportRequest
  } catch {
    return jsonResponse({ error: '请求体不是合法 JSON' }, 400)
  }

  if (!body || typeof body !== 'object') {
    return jsonResponse({ error: '请求体格式错误' }, 400)
  }
  if (!isValidMode(body.mode)) {
    return jsonResponse({ error: '无效的导入模式' }, 400)
  }
  const data = body.data
  if (!data || typeof data !== 'object' || !Array.isArray(data.projects)) {
    return jsonResponse({ error: '数据快照格式错误' }, 400)
  }
  if (data.version !== 1) {
    return jsonResponse(
      { error: `不支持的快照版本: ${String(data.version)}` },
      400,
    )
  }

  const result: ImportResult = {
    imported: { projects: 0, files: 0 },
    skipped: { projects: 0, files: 0 },
    errors: [],
  }
  const cacheTargets: { projectId: string; filename: string }[] = []

  // 替换模式：先清空所有项目与文件（保留管理员密码与 session 密钥）
  if (body.mode === 'replace') {
    const deletedFileKeys = await purgeByPrefix(env, 'file:')
    await purgeByPrefix(env, 'proj:')
    for (const keyName of deletedFileKeys) {
      const target = parseFileKeyTarget(keyName)
      if (target) cacheTargets.push(target)
    }
  }

  for (const exported of data.projects) {
    if (!exported || typeof exported !== 'object') {
      result.errors.push('跳过无效的项目条目')
      continue
    }
    const { id, name, createdAt, files } = exported

    if (!isValidProjectId(id)) {
      result.errors.push(`项目 ID 不合法: ${String(id)}`)
      continue
    }
    if (!isValidProjectName(name)) {
      result.errors.push(`项目 ${id} 名称不合法`)
      continue
    }

    const existing =
      body.mode === 'replace'
        ? null
        : await env.KV_BINDING.get(projectKey(id))
    if (existing && body.mode === 'skip') {
      result.skipped.projects += 1
      const filesArr = Array.isArray(files) ? files : []
      result.skipped.files += filesArr.length
      continue
    }

    // 预校验并整理待写入的文件列表
    const filesArr = Array.isArray(files) ? files : []
    const validFiles: { filename: string; content: string; size: number }[] = []
    const nextFileSet = new Set<string>()
    for (const file of filesArr) {
      if (!file || typeof file !== 'object') {
        result.errors.push(`项目 ${id} 含无效文件条目`)
        continue
      }
      const parsed = parseFilename(file.filename)
      if (!parsed) {
        result.errors.push(`项目 ${id} 文件名不合法: ${String(file.filename)}`)
        continue
      }
      if (typeof file.content !== 'string') {
        result.errors.push(`项目 ${id} 文件 ${parsed.full} 内容非字符串`)
        continue
      }
      let toStore = file.content
      if (parsed.ext === 'json') {
        try {
          toStore = JSON.stringify(JSON.parse(file.content), null, 2)
        } catch {
          result.errors.push(`项目 ${id} 文件 ${parsed.full} JSON 格式无效`)
          continue
        }
      }
      const size = utf8ByteLength(toStore)
      if (size > MAX_FILE_BYTES) {
        result.errors.push(`项目 ${id} 文件 ${parsed.full} 超过体积上限`)
        continue
      }
      validFiles.push({ filename: parsed.full, content: toStore, size })
      nextFileSet.add(parsed.full)
    }

    // overwrite 模式：先清理同 ID 项目中不在本次备份里的旧文件，确保覆盖语义一致
    if (existing && body.mode === 'overwrite') {
      const prefix = fileKeyPrefix(id)
      const oldKeys = await listKeysByPrefix(env, prefix)
      const stale = oldKeys
        .map((k) => ({ key: k.name, filename: k.name.slice(prefix.length) }))
        .filter((entry) => entry.filename && !nextFileSet.has(entry.filename))
      await mapWithConcurrency(stale, KV_CONCURRENCY, async (entry) => {
        await env.KV_BINDING.delete(entry.key)
        cacheTargets.push({ projectId: id, filename: entry.filename })
      })
    }

    const project: Project = {
      id,
      name: name.trim(),
      createdAt:
        typeof createdAt === 'number' && createdAt > 0
          ? createdAt
          : Date.now(),
    }
    await putProject(env, project)
    result.imported.projects += 1

    await mapWithConcurrency(validFiles, KV_CONCURRENCY, async (file) => {
      await putFileWithMeta(env, id, file.filename, file.content, {
        size: file.size,
      })
      cacheTargets.push({ projectId: id, filename: file.filename })
      result.imported.files += 1
    })
  }

  scheduleCachePurge(ctx, cacheTargets)
  return jsonResponse({ ok: true, result })
}

// ===== entry =====

export const onRequest: PagesFunction<Env> = async (ctx) => {
  const { request, env, params } = ctx
  const segments = getSegments(params.route)
  const method = request.method.toUpperCase()
  const [resource, idSegment, filenameSegment] = segments

  // 1. 无需鉴权的认证管理接口
  if (resource === 'auth-status' && segments.length === 1 && method === 'GET') {
    const kvMissing = requireKvBinding(env)
    if (kvMissing) return kvMissing
    return jsonResponse(await getAuthStatus(request, env))
  }

  if (resource === 'setup' && segments.length === 1 && method === 'POST') {
    let body: { token?: unknown; password?: unknown }
    try {
      body = (await request.json()) as { token?: unknown; password?: unknown }
    } catch {
      return jsonResponse({ error: '请求体不是合法 JSON' }, 400)
    }
    const rawPassword =
      body.password !== undefined ? body.password : body.token
    return setupAdminToken(request, env, rawPassword)
  }

  if (resource === 'login' && segments.length === 1 && method === 'POST') {
    let body: { password?: unknown; token?: unknown }
    try {
      body = (await request.json()) as { password?: unknown; token?: unknown }
    } catch {
      return jsonResponse({ error: '请求体不是合法 JSON' }, 400)
    }
    const rawPassword =
      body.password !== undefined ? body.password : body.token
    return loginAdmin(request, env, rawPassword)
  }

  if (resource === 'logout' && segments.length === 1 && method === 'POST') {
    return logoutAdmin(request)
  }

  // 2. 以下接口均需鉴权（Cookie 或 Bearer）
  const unauthorized = await requireAuth(request, env)
  if (unauthorized) return unauthorized

  if (
    resource === 'change-password' &&
    segments.length === 1 &&
    method === 'POST'
  ) {
    let body: { oldPassword?: unknown; newPassword?: unknown }
    try {
      body = (await request.json()) as {
        oldPassword?: unknown
        newPassword?: unknown
      }
    } catch {
      return jsonResponse({ error: '请求体不是合法 JSON' }, 400)
    }
    return changeAdminPassword(request, env, body.oldPassword, body.newPassword)
  }

  if (resource === 'projects') {
    if (segments.length === 1 && method === 'GET') {
      return listProjects(ctx)
    }
    if (segments.length === 1 && method === 'POST') {
      return createProject(request, env)
    }
    if (segments.length === 2 && method === 'PUT') {
      return updateProject(ctx, idSegment)
    }
    if (segments.length === 2 && method === 'DELETE') {
      return deleteProject(ctx, idSegment)
    }
  }

  if (resource === 'files') {
    if (segments.length === 2) {
      if (method === 'GET') return listFiles(env, idSegment)
      if (method === 'POST') return saveFile(ctx, idSegment)
      if (method === 'DELETE') return deleteFile(ctx, idSegment)
    }
    if (segments.length === 3 && method === 'GET') {
      return getFile(env, idSegment, filenameSegment)
    }
  }

  if (resource === 'export' && segments.length === 1 && method === 'GET') {
    return exportAll(ctx)
  }

  if (resource === 'import' && segments.length === 1 && method === 'POST') {
    return importAll(ctx)
  }

  return jsonResponse({ error: 'Not Found' }, 404)
}
