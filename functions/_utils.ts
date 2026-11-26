// Functions 公用工具：鉴权（HttpOnly Cookie + Bearer）、PBKDF2 密码哈希、登录限流、校验、KV 键、并发与缓存工具
import type { Env, FileExt } from './_types'

const ADMIN_TOKEN_HASH_KEY = 'settings:admin_token_sha256'
const SESSION_SECRET_KEY = 'settings:session_secret'
const MIN_ADMIN_TOKEN_LENGTH = 8

export const SESSION_COOKIE_NAME = 'tusi_session'
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60 // 7 天
export const ADMIN_CSRF_HEADER = 'X-Requested-With'
export const ADMIN_CSRF_VALUE = 'tusi-admin'

// 单文件体积上限：10 MiB（安全低于 Workers KV 25 MiB 限制）
export const MAX_FILE_BYTES = 10 * 1024 * 1024

// PBKDF2 参数：Web Crypto 支持，100000 次迭代 + 16 字节随机盐 + 32 字节派生密钥
const PBKDF2_PREFIX = 'pbkdf2$'
const PBKDF2_ITERATIONS = 100000
const PBKDF2_SALT_BYTES = 16
const PBKDF2_KEY_BITS = 256

// 登录失败限流参数：5 分钟内连续失败 5 次触发 429
const LOGIN_RATE_LIMIT_MAX = 5
const LOGIN_RATE_LIMIT_TTL_SECONDS = 300

const KV_BINDING_ERROR =
  'KV_BINDING 未绑定。请在 Cloudflare Pages → Settings → Bindings 中添加名为 KV_BINDING 的 KV 命名空间绑定，然后重新部署一次。'

// ===== 编码与密码学基础工具 =====

function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0')
  }
  return out
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) return null
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return out
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}

function base64UrlToBytes(input: string): Uint8Array | null {
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) return null
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') +
    '='.repeat((4 - (input.length % 4)) % 4)
  try {
    const binary = atob(padded)
    const out = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i)
    }
    return out
  } catch {
    return null
  }
}

async function sha256Bytes(value: string): Promise<Uint8Array> {
  const bytes = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return new Uint8Array(digest)
}

async function sha256Hex(value: string): Promise<string> {
  return bytesToHex(await sha256Bytes(value))
}

// 常量时间比较两个定长字节数组
function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i]
  }
  return diff === 0
}

// 常量时间比较两个等长字符串（非等长时直接返回 false，仅用于定长哈希/签名）
function equalFixedText(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

// 密码合法性：保留原字符不做 trim，要求总长度 >= 8 且不能全是空白
function isValidPassword(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= MIN_ADMIN_TOKEN_LENGTH &&
    value.trim().length > 0
  )
}

// ===== PBKDF2 密码哈希与平滑迁移 =====

async function derivePbkdf2Hex(
  password: string,
  salt: Uint8Array,
  iterations: number,
): Promise<string> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  )
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt,
      iterations,
    },
    keyMaterial,
    PBKDF2_KEY_BITS,
  )
  return bytesToHex(new Uint8Array(bits))
}

async function hashPasswordPbkdf2(password: string): Promise<string> {
  const salt = new Uint8Array(PBKDF2_SALT_BYTES)
  crypto.getRandomValues(salt)
  const hashHex = await derivePbkdf2Hex(password, salt, PBKDF2_ITERATIONS)
  return `${PBKDF2_PREFIX}${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${hashHex}`
}

interface PasswordVerifyResult {
  valid: boolean
  needsUpgrade: boolean
}

async function verifyStoredPasswordHash(
  password: string,
  stored: string,
): Promise<PasswordVerifyResult> {
  if (stored.startsWith(PBKDF2_PREFIX)) {
    const parts = stored.split('$')
    if (parts.length !== 4) return { valid: false, needsUpgrade: false }
    const iterations = Number(parts[1])
    const saltBytes = hexToBytes(parts[2])
    const expectedHex = parts[3]
    if (
      !Number.isInteger(iterations) ||
      iterations < 1 ||
      !saltBytes ||
      saltBytes.length === 0 ||
      !/^[0-9a-f]{64}$/i.test(expectedHex)
    ) {
      return { valid: false, needsUpgrade: false }
    }
    const derivedHex = await derivePbkdf2Hex(password, saltBytes, iterations)
    return {
      valid: equalFixedText(derivedHex, expectedHex.toLowerCase()),
      needsUpgrade: false,
    }
  }

  // 兼容旧版裸 SHA-256 hex
  const candidateHex = await sha256Hex(password)
  const valid = equalFixedText(candidateHex, stored.toLowerCase())
  return { valid, needsUpgrade: valid }
}

// 统一校验输入密码（支持 ADMIN_TOKEN 环境变量模式与 KV 模式；旧版 SHA-256 验证通过时自动升级为 PBKDF2）
async function verifyAdminPassword(
  env: Env,
  password: string,
  storedHashOverride?: string | null,
): Promise<{
  ok: boolean
  setupRequired?: boolean
  versionHash?: string
}> {
  if (env.ADMIN_TOKEN) {
    // 双方先取 SHA-256 再常量时间比较，避免长度/时序泄露
    const [a, b] = await Promise.all([
      sha256Bytes(password),
      sha256Bytes(env.ADMIN_TOKEN),
    ])
    if (!equalBytes(a, b)) return { ok: false }
    return { ok: true, versionHash: bytesToHex(b).slice(0, 16) }
  }

  const stored =
    storedHashOverride !== undefined
      ? storedHashOverride
      : await env.KV_BINDING.get(ADMIN_TOKEN_HASH_KEY)
  if (!stored) {
    return { ok: false, setupRequired: true }
  }

  const verified = await verifyStoredPasswordHash(password, stored)
  if (!verified.valid) return { ok: false }

  let effectiveStored = stored
  if (verified.needsUpgrade) {
    try {
      const upgraded = await hashPasswordPbkdf2(password)
      await env.KV_BINDING.put(ADMIN_TOKEN_HASH_KEY, upgraded)
      effectiveStored = upgraded
    } catch {
      // 升级写回失败不阻断正常登录
    }
  }

  const versionHash = await computePasswordVersion(env, effectiveStored)
  return { ok: true, versionHash: versionHash ?? undefined }
}

// 计算当前密码版本号（16 位 hex）：修改密码或环境变量后自动变化，立即失效所有旧 Cookie
async function computePasswordVersion(
  env: Env,
  storedHash?: string | null,
): Promise<string | null> {
  if (env.ADMIN_TOKEN) {
    return (await sha256Hex(env.ADMIN_TOKEN)).slice(0, 16)
  }
  const stored =
    storedHash !== undefined
      ? storedHash
      : await env.KV_BINDING.get(ADMIN_TOKEN_HASH_KEY)
  if (!stored) return null
  return (await sha256Hex(stored)).slice(0, 16)
}

// ===== Session Cookie（HMAC-SHA256）=====

interface SessionPayload {
  exp: number
  ver: string
}

async function getSessionSecretBytes(
  env: Env,
  createIfMissing: boolean,
): Promise<Uint8Array | null> {
  if (env.ADMIN_TOKEN) {
    // 环境变量模式：确定性派生签名密钥，零额外 KV 写入
    return sha256Bytes(`tusi-session-key:${env.ADMIN_TOKEN}`)
  }
  if (!env.KV_BINDING) return null

  const existing = await env.KV_BINDING.get(SESSION_SECRET_KEY)
  if (existing) {
    const parsed = hexToBytes(existing)
    if (parsed && parsed.length >= 16) return parsed
  }
  if (!createIfMissing) return null

  const fresh = new Uint8Array(32)
  crypto.getRandomValues(fresh)
  await env.KV_BINDING.put(SESSION_SECRET_KEY, bytesToHex(fresh))
  return fresh
}

async function signHmacSha256(
  secret: Uint8Array,
  message: string,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    secret,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const sig = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(message),
  )
  return new Uint8Array(sig)
}

async function createSessionToken(
  env: Env,
  versionHash: string,
): Promise<string | null> {
  const secret = await getSessionSecretBytes(env, true)
  if (!secret) return null
  const payload: SessionPayload = {
    exp: Date.now() + SESSION_TTL_SECONDS * 1000,
    ver: versionHash,
  }
  const encodedPayload = bytesToBase64Url(
    new TextEncoder().encode(JSON.stringify(payload)),
  )
  const sigBytes = await signHmacSha256(secret, encodedPayload)
  const encodedSig = bytesToBase64Url(sigBytes)
  return `${encodedPayload}.${encodedSig}`
}

function isHttpsRequest(request: Request): boolean {
  try {
    return new URL(request.url).protocol === 'https:'
  } catch {
    return false
  }
}

function buildSessionSetCookieHeader(
  request: Request,
  token: string,
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${token}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/admin-api',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ]
  if (isHttpsRequest(request)) {
    parts.push('Secure')
  }
  return parts.join('; ')
}

function buildClearSessionCookieHeader(request: Request): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/admin-api',
    'Max-Age=0',
  ]
  if (isHttpsRequest(request)) {
    parts.push('Secure')
  }
  return parts.join('; ')
}

function extractCookieValue(request: Request, name: string): string | null {
  const cookieHeader = request.headers.get('Cookie')
  if (!cookieHeader) return null
  const pairs = cookieHeader.split(';')
  for (const pair of pairs) {
    const idx = pair.indexOf('=')
    if (idx === -1) continue
    const k = pair.slice(0, idx).trim()
    if (k === name) {
      return pair.slice(idx + 1).trim()
    }
  }
  return null
}

async function verifySessionCookie(
  request: Request,
  env: Env,
): Promise<boolean> {
  const rawToken = extractCookieValue(request, SESSION_COOKIE_NAME)
  if (!rawToken) return false

  const dotIdx = rawToken.indexOf('.')
  if (dotIdx <= 0 || dotIdx === rawToken.length - 1) return false
  if (rawToken.indexOf('.', dotIdx + 1) !== -1) return false

  const encodedPayload = rawToken.slice(0, dotIdx)
  const encodedSig = rawToken.slice(dotIdx + 1)

  const sigBytes = base64UrlToBytes(encodedSig)
  const payloadBytes = base64UrlToBytes(encodedPayload)
  if (!sigBytes || !payloadBytes) return false

  const secret = await getSessionSecretBytes(env, false)
  if (!secret) return false

  const expectedSig = await signHmacSha256(secret, encodedPayload)
  if (!equalBytes(sigBytes, expectedSig)) return false

  let payload: Partial<SessionPayload>
  try {
    payload = JSON.parse(
      new TextDecoder().decode(payloadBytes),
    ) as Partial<SessionPayload>
  } catch {
    return false
  }

  if (
    typeof payload.exp !== 'number' ||
    typeof payload.ver !== 'string' ||
    payload.exp <= Date.now()
  ) {
    return false
  }

  const currentVer = await computePasswordVersion(env)
  if (!currentVer) return false
  return equalFixedText(payload.ver, currentVer)
}

// ===== 登录限流（Cache API，零额外 KV 写入，本地异常时静默降级）=====

function getClientIp(request: Request): string {
  const cfIp = request.headers.get('CF-Connecting-IP')?.trim()
  if (cfIp) return cfIp
  const xff = request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim()
  if (xff) return xff
  return 'unknown'
}

function getDefaultCache(): Cache | null {
  try {
    const c = (caches as unknown as { default?: Cache })?.default
    return c ?? null
  } catch {
    return null
  }
}

function loginRateLimitKey(ip: string): Request {
  return new Request(
    `https://tusi.internal/ratelimit/login/${encodeURIComponent(ip)}`,
  )
}

async function getLoginFailureCount(request: Request): Promise<number> {
  const cache = getDefaultCache()
  if (!cache) return 0
  try {
    const cached = await cache.match(loginRateLimitKey(getClientIp(request)))
    if (!cached) return 0
    const data = (await cached.json()) as { count?: unknown }
    return typeof data.count === 'number' && data.count > 0 ? data.count : 0
  } catch {
    return 0
  }
}

async function recordLoginFailure(
  request: Request,
  nextCount: number,
): Promise<void> {
  const cache = getDefaultCache()
  if (!cache) return
  try {
    const res = new Response(JSON.stringify({ count: nextCount }), {
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': `public, max-age=${LOGIN_RATE_LIMIT_TTL_SECONDS}`,
      },
    })
    await cache.put(loginRateLimitKey(getClientIp(request)), res)
  } catch {
    // 本地环境无 Cache API 时静默降级
  }
}

async function clearLoginFailures(request: Request): Promise<void> {
  const cache = getDefaultCache()
  if (!cache) return
  try {
    await cache.delete(loginRateLimitKey(getClientIp(request)))
  } catch {
    // 忽略
  }
}

// ===== 鉴权公开接口 =====

export async function isAdminSetupRequired(env: Env): Promise<boolean> {
  if (env.ADMIN_TOKEN) return false
  if (!env.KV_BINDING) return true
  return !(await env.KV_BINDING.get(ADMIN_TOKEN_HASH_KEY))
}

export function requireKvBinding(env: Env): Response | null {
  return env.KV_BINDING ? null : jsonResponse({ error: KV_BINDING_ERROR }, 500)
}

export type AuthMethod = 'cookie' | 'bearer'

export interface AuthCheckResult {
  authenticated: boolean
  method?: AuthMethod
  setupRequired?: boolean
}

// 内部鉴权检查：优先检查 tusi_session Cookie，其次检查 Authorization: Bearer
async function checkAuth(
  request: Request,
  env: Env,
): Promise<AuthCheckResult> {
  if (!env.ADMIN_TOKEN && !env.KV_BINDING) {
    return { authenticated: false, setupRequired: true }
  }

  // 1. 优先校验 HttpOnly Session Cookie
  if (await verifySessionCookie(request, env)) {
    return { authenticated: true, method: 'cookie' }
  }

  // 2. 兼容 Authorization: Bearer <password>
  const auth = request.headers.get('Authorization') ?? ''
  if (auth.startsWith('Bearer ')) {
    const token = auth.slice('Bearer '.length)
    if (token) {
      const verified = await verifyAdminPassword(env, token)
      if (verified.ok) {
        return { authenticated: true, method: 'bearer' }
      }
      if (verified.setupRequired) {
        return { authenticated: false, setupRequired: true }
      }
    }
  }

  const setupRequired = await isAdminSetupRequired(env)
  return { authenticated: false, setupRequired }
}

export async function isAuthenticated(
  request: Request,
  env: Env,
): Promise<boolean> {
  const res = await checkAuth(request, env)
  return res.authenticated
}

// 返回给前端的鉴权状态：{ setupRequired, authenticated, envManaged }
export async function getAuthStatus(
  request: Request,
  env: Env,
): Promise<{
  setupRequired: boolean
  authenticated: boolean
  envManaged: boolean
}> {
  const envManaged = Boolean(env.ADMIN_TOKEN)
  const setupRequired = await isAdminSetupRequired(env)
  const authenticated = setupRequired
    ? false
    : await isAuthenticated(request, env)
  return { setupRequired, authenticated, envManaged }
}

// 校验鉴权；通过返回 null，否则返回 401/403/500 Response
// 当使用 Cookie 鉴权执行写操作（POST/PUT/DELETE/PATCH）时，额外要求自定义头 X-Requested-With: tusi-admin
// 防止同源静态 HTML 绕过 sandbox 发起 CSRF/XSS 越权调用；Bearer 模式（CLI/脚本）不受此限制
export async function requireAuth(
  request: Request,
  env: Env,
): Promise<Response | null> {
  const kvMissing = requireKvBinding(env)
  if (kvMissing) return kvMissing

  const result = await checkAuth(request, env)
  if (!result.authenticated) {
    if (result.setupRequired) {
      return jsonResponse(
        { error: '需要先设置管理员密码', setupRequired: true },
        401,
      )
    }
    return jsonResponse({ error: '未授权' }, 401)
  }

  const method = request.method.toUpperCase()
  const isWriteMethod =
    method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS'
  if (result.method === 'cookie' && isWriteMethod) {
    const csrfHeader = request.headers.get(ADMIN_CSRF_HEADER)
    if (csrfHeader !== ADMIN_CSRF_VALUE) {
      return jsonResponse({ error: '缺少安全校验请求头' }, 403)
    }
  }

  return null
}

// 首次初始化管理员密码：写入 PBKDF2 哈希并自动签发 Session Cookie
export async function setupAdminToken(
  request: Request,
  env: Env,
  token: unknown,
): Promise<Response> {
  if (env.ADMIN_TOKEN) {
    return jsonResponse({ error: '已通过环境变量配置管理员密码' }, 409)
  }
  if (!isValidPassword(token)) {
    return jsonResponse({ error: '管理员密码至少需要 8 位且不能全为空白' }, 400)
  }
  const kvMissing = requireKvBinding(env)
  if (kvMissing) return kvMissing
  if (!(await isAdminSetupRequired(env))) {
    return jsonResponse({ error: '管理员密码已设置' }, 409)
  }

  const hashed = await hashPasswordPbkdf2(token)
  await env.KV_BINDING.put(ADMIN_TOKEN_HASH_KEY, hashed)

  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
  })
  const versionHash = await computePasswordVersion(env, hashed)
  if (versionHash) {
    const sessionToken = await createSessionToken(env, versionHash)
    if (sessionToken) {
      headers.append(
        'Set-Cookie',
        buildSessionSetCookieHeader(request, sessionToken),
      )
    }
  }
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers })
}

// 登录：校验密码 + IP 限流 + 签发 HttpOnly Session Cookie
export async function loginAdmin(
  request: Request,
  env: Env,
  password: unknown,
): Promise<Response> {
  const kvMissing = requireKvBinding(env)
  if (kvMissing) return kvMissing

  if (await isAdminSetupRequired(env)) {
    return jsonResponse(
      { error: '需要先设置管理员密码', setupRequired: true },
      400,
    )
  }

  const failures = await getLoginFailureCount(request)
  if (failures >= LOGIN_RATE_LIMIT_MAX) {
    return jsonResponse(
      { error: '登录失败次数过多，请 5 分钟后再试' },
      429,
    )
  }

  if (typeof password !== 'string' || password.length === 0) {
    return jsonResponse({ error: '请输入管理员密码' }, 400)
  }

  const verified = await verifyAdminPassword(env, password)
  if (!verified.ok || !verified.versionHash) {
    await recordLoginFailure(request, failures + 1)
    return jsonResponse({ error: '密码错误' }, 401)
  }

  await clearLoginFailures(request)

  const sessionToken = await createSessionToken(env, verified.versionHash)
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
  })
  if (sessionToken) {
    headers.append(
      'Set-Cookie',
      buildSessionSetCookieHeader(request, sessionToken),
    )
  }
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers })
}

// 登出：清除 Session Cookie
export function logoutAdmin(request: Request): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
  })
  headers.append('Set-Cookie', buildClearSessionCookieHeader(request))
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers })
}

// 修改管理员密码：旧密码错误返回 400（避免前端误判 401 踢出登录），成功后下发新 ver 的 Session Cookie
export async function changeAdminPassword(
  request: Request,
  env: Env,
  oldPassword: unknown,
  newPassword: unknown,
): Promise<Response> {
  if (env.ADMIN_TOKEN) {
    return jsonResponse(
      { error: '当前通过环境变量配置密码，无法在线修改' },
      409,
    )
  }
  const kvMissing = requireKvBinding(env)
  if (kvMissing) return kvMissing
  if (typeof oldPassword !== 'string' || oldPassword.length === 0) {
    return jsonResponse({ error: '请输入当前密码' }, 400)
  }
  if (!isValidPassword(newPassword)) {
    return jsonResponse({ error: '新密码至少需要 8 位且不能全为空白' }, 400)
  }

  const storedHash = await env.KV_BINDING.get(ADMIN_TOKEN_HASH_KEY)
  if (!storedHash) {
    return jsonResponse({ error: '尚未初始化密码', setupRequired: true }, 400)
  }

  const oldCheck = await verifyStoredPasswordHash(oldPassword, storedHash)
  if (!oldCheck.valid) {
    return jsonResponse({ error: '当前密码不正确' }, 400)
  }

  const sameCheck = await verifyStoredPasswordHash(newPassword, storedHash)
  if (sameCheck.valid) {
    return jsonResponse({ error: '新密码不能与当前密码相同' }, 400)
  }

  const nextHash = await hashPasswordPbkdf2(newPassword)
  await env.KV_BINDING.put(ADMIN_TOKEN_HASH_KEY, nextHash)

  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
  })
  const nextVer = await computePasswordVersion(env, nextHash)
  if (nextVer) {
    const sessionToken = await createSessionToken(env, nextVer)
    if (sessionToken) {
      headers.append(
        'Set-Cookie',
        buildSessionSetCookieHeader(request, sessionToken),
      )
    }
  }
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers })
}

// ===== 业务参数校验 =====

// 项目 ID：必须以小写字母或数字开头，仅允许小写字母、数字、下划线、连字符；长度 1~32
const PROJECT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/
// 保留字：会与系统路径冲突，禁止用作项目 ID
const RESERVED_IDS: ReadonlySet<string> = new Set([
  'admin',
  'admin-api',
  'assets',
  'api',
  'static',
  'public',
  'favicon.ico',
  '_routes',
  '_redirects',
  '_headers',
])
export function isValidProjectId(id: unknown): id is string {
  return (
    typeof id === 'string' && PROJECT_ID_RE.test(id) && !RESERVED_IDS.has(id)
  )
}

// 项目中文名：1~32 字符，去除前后空白后非空
export function isValidProjectName(name: unknown): name is string {
  if (typeof name !== 'string') return false
  const trimmed = name.trim()
  return trimmed.length > 0 && trimmed.length <= 32
}

// 文件名（含扩展名）：basename 仅允许字母、数字、下划线、连字符，1~64 位；扩展名必须是 json/md/html
const FILENAME_RE = /^([a-zA-Z0-9_-]{1,64})\.(json|md|html)$/
export function parseFilename(
  raw: unknown,
): { basename: string; ext: FileExt; full: string } | null {
  if (typeof raw !== 'string') return null
  const m = FILENAME_RE.exec(raw)
  if (!m) return null
  return { basename: m[1], ext: m[2] as FileExt, full: raw }
}

// 扩展名 → Content-Type 映射
export function contentTypeOf(ext: FileExt): string {
  if (ext === 'json') return 'application/json; charset=utf-8'
  if (ext === 'md') return 'text/markdown; charset=utf-8'
  return 'text/html; charset=utf-8'
}

// ===== KV 键命名规则 =====
//   proj:<id>            → JSON 字符串 { id, name, createdAt } + metadata { name, createdAt }
//   file:<id>:<filename> → 文件原始内容 + metadata { size, updatedAt, etag }
export function projectKey(id: string): string {
  return `proj:${id}`
}
export function fileKey(projectId: string, filename: string): string {
  return `file:${projectId}:${filename}`
}
export function fileKeyPrefix(projectId: string): string {
  return `file:${projectId}:`
}

// ===== ETag / 大小 / 并发 / 边缘缓存失效 =====

export function utf8ByteLength(content: string): number {
  return new TextEncoder().encode(content).byteLength
}

export async function computeEtag(content: string): Promise<string> {
  const hex = await sha256Hex(content)
  return `"${hex.slice(0, 16)}"`
}

// 受控并发 map：避免无限制 Promise.all 触发 Workers 并发/subrequest 抖动
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return []
  const concurrency = Math.max(1, Math.min(limit, items.length))
  const results = new Array<R>(items.length)
  let nextIndex = 0

  async function worker(): Promise<void> {
    for (;;) {
      const idx = nextIndex
      if (idx >= items.length) return
      nextIndex += 1
      results[idx] = await fn(items[idx], idx)
    }
  }

  const workers: Promise<void>[] = []
  for (let i = 0; i < concurrency; i += 1) {
    workers.push(worker())
  }
  await Promise.all(workers)
  return results
}

// 构造公开文件的规范缓存键（不含 query，确保缓存命中与删除键完全一致）
export function buildPublicCacheKey(
  request: Request,
  projectId: string,
  filename: string,
): Request {
  const url = new URL(`/${projectId}/${filename}`, request.url)
  return new Request(url.toString(), { method: 'GET' })
}

// 主动清除公开文件边缘缓存（兼容本地 dev 无 Cache API 场景）
export async function purgePublicCache(
  request: Request,
  projectId: string,
  filename: string,
): Promise<void> {
  const cache = getDefaultCache()
  if (!cache) return
  try {
    await cache.delete(buildPublicCacheKey(request, projectId, filename))
  } catch {
    // 忽略本地环境缓存异常
  }
}

// 统一 JSON 响应
export function jsonResponse(data: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  })
}
