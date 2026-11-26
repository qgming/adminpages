// 管理 API 客户端：基于 HttpOnly Cookie 鉴权，统一附带 CSRF 防护请求头与错误处理
import type {
  AuthStatus,
  CreateProjectRequest,
  DeleteFileRequest,
  ExportSnapshot,
  FileDetail,
  FileItem,
  ImportMode,
  ImportResult,
  Project,
  SaveFileRequest,
} from '@/types'

// 迁移清理：移除早期版本残留在 localStorage 中的明文密码
const LEGACY_TOKEN_STORAGE_KEY = 'tusi-admin-token'
if (typeof localStorage !== 'undefined') {
  try {
    localStorage.removeItem(LEGACY_TOKEN_STORAGE_KEY)
  } catch {
    // 忽略私有模式或受限环境错误
  }
}

// 401 时抛出此错误，调用方需重新弹出登录/初始化弹窗
export class UnauthorizedError extends Error {
  setupRequired: boolean

  constructor(setupRequired = false, message = '未授权') {
    super(message)
    this.name = 'UnauthorizedError'
    this.setupRequired = setupRequired
  }
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  headers.set('X-Requested-With', 'tusi-admin')
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const res = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers,
  })
  let data: unknown = null
  const text = await res.text()
  if (text) {
    try {
      data = JSON.parse(text)
    } catch {
      data = text
    }
  }
  const errorMessage =
    data && typeof data === 'object' && 'error' in data
      ? String((data as { error: unknown }).error)
      : null

  if (res.status === 401) {
    const setupRequired =
      !!data &&
      typeof data === 'object' &&
      'setupRequired' in data &&
      Boolean((data as { setupRequired: unknown }).setupRequired)
    throw new UnauthorizedError(setupRequired, errorMessage ?? '未授权')
  }
  if (!res.ok) {
    throw new Error(errorMessage ?? `请求失败 (${res.status})`)
  }
  return data as T
}

// ===== auth =====

export function getAuthStatus(): Promise<AuthStatus> {
  return apiFetch<AuthStatus>('/admin-api/auth-status').then((data) => ({
    setupRequired: !!data?.setupRequired,
    authenticated: !!data?.authenticated,
    envManaged: !!data?.envManaged,
  }))
}

export function setupAdminToken(token: string): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>('/admin-api/setup', {
    method: 'POST',
    body: JSON.stringify({ token }),
  })
}

export function loginAdmin(password: string): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>('/admin-api/login', {
    method: 'POST',
    body: JSON.stringify({ password }),
  })
}

export function logoutAdmin(): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>('/admin-api/logout', {
    method: 'POST',
  })
}

// 修改管理员密码：旧密码错误返回 400（不会踢出登录），成功会刷新 HttpOnly Cookie
export function changeAdminPassword(
  oldPassword: string,
  newPassword: string,
): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>('/admin-api/change-password', {
    method: 'POST',
    body: JSON.stringify({ oldPassword, newPassword }),
  })
}

// ===== projects =====

export function listProjects(): Promise<{ projects: Project[] }> {
  return apiFetch<{ projects: Project[] }>('/admin-api/projects').then(
    (data) => ({
      projects: Array.isArray(data?.projects) ? data.projects : [],
    }),
  )
}

export function createProject(
  req: CreateProjectRequest,
): Promise<{ ok: true; project: Project }> {
  return apiFetch<{ ok: true; project: Project }>('/admin-api/projects', {
    method: 'POST',
    body: JSON.stringify(req),
  })
}

export function deleteProject(id: string): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>(
    `/admin-api/projects/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  )
}

// 更新项目元信息：name 可选，newId 可选（若与原 id 不同则会触发后端的 ID 迁移）
export function updateProject(
  id: string,
  req: { name?: string; newId?: string },
): Promise<{ ok: true; project: Project }> {
  return apiFetch<{ ok: true; project: Project }>(
    `/admin-api/projects/${encodeURIComponent(id)}`,
    {
      method: 'PUT',
      body: JSON.stringify(req),
    },
  )
}

// ===== files =====

export function listFiles(
  projectId: string,
): Promise<{ project: Project; items: FileItem[] }> {
  return apiFetch<{ project: Project; items: FileItem[] }>(
    `/admin-api/files/${encodeURIComponent(projectId)}`,
  ).then((data) => ({
    project: data.project,
    items: Array.isArray(data?.items) ? data.items : [],
  }))
}

// 读取单个文件最新内容（走管理鉴权接口，绕开公开缓存）
export function getFileContent(
  projectId: string,
  filename: string,
): Promise<FileDetail> {
  return apiFetch<FileDetail>(
    `/admin-api/files/${encodeURIComponent(projectId)}/${encodeURIComponent(filename)}`,
  )
}

export function saveFile(
  projectId: string,
  req: SaveFileRequest,
): Promise<{ ok: true; content: string }> {
  return apiFetch<{ ok: true; content: string }>(
    `/admin-api/files/${encodeURIComponent(projectId)}`,
    {
      method: 'POST',
      body: JSON.stringify(req),
    },
  )
}

export function deleteFile(
  projectId: string,
  req: DeleteFileRequest,
): Promise<{ ok: true }> {
  return apiFetch<{ ok: true }>(
    `/admin-api/files/${encodeURIComponent(projectId)}`,
    {
      method: 'DELETE',
      body: JSON.stringify(req),
    },
  )
}

// ===== export / import =====

export function exportAll(): Promise<ExportSnapshot> {
  return apiFetch<ExportSnapshot>('/admin-api/export')
}

export function importAll(
  data: ExportSnapshot,
  mode: ImportMode,
): Promise<{ ok: true; result: ImportResult }> {
  return apiFetch<{ ok: true; result: ImportResult }>('/admin-api/import', {
    method: 'POST',
    body: JSON.stringify({ data, mode }),
  })
}
