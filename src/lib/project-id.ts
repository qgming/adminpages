// 共享项目 ID 校验常量（与后端保留路由保持同步）
export const PROJECT_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/

export const RESERVED_IDS = new Set([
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

export function validateProjectId(id: string): string | null {
  if (!PROJECT_ID_RE.test(id)) {
    return '只允许小写字母、数字、下划线、连字符（首字符必须是字母或数字，1-32 位）'
  }
  if (RESERVED_IDS.has(id)) {
    return `"${id}" 为系统保留路径，请换一个项目 ID`
  }
  return null
}
