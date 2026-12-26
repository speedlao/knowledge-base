/** API 端点封装：与 doc/design.md §5.2 契约一一对应 */
import { apiRequest, encodePathSegments } from './client'
import type {
  AdminUser,
  CommitDetail,
  DiffResult,
  EntryDetail,
  HistoryResult,
  PutEntryResult,
  SearchResult,
  TreeStat,
  UserInfo,
} from './types'

export const authApi = {
  login: (username: string, password: string) =>
    apiRequest<UserInfo>('POST', '/auth/login', { body: { username, password } }),
  logout: () => apiRequest<void>('POST', '/auth/logout'),
  me: () => apiRequest<UserInfo>('GET', '/me'),
}

export const adminApi = {
  list: () => apiRequest<{ users: AdminUser[] }>('GET', '/admin/users'),
  create: (username: string, password: string, is_admin: boolean) =>
    apiRequest<AdminUser>('POST', '/admin/users', { body: { username, password, is_admin } }),
  patch: (username: string, patch: { password?: string; is_active?: boolean; is_admin?: boolean }) =>
    apiRequest<AdminUser>('PATCH', `/admin/users/${encodeURIComponent(username)}`, { body: patch }),
}

export const treeApi = {
  get: () => apiRequest<{ root: TreeStat[] }>('GET', '/tree'),
}

export const entriesApi = {
  get: (path: string) => apiRequest<EntryDetail>('GET', `/entries/${encodePathSegments(path)}`),
  put: (path: string, content: string, opts: { base_etag?: string; message?: string } = {}) =>
    apiRequest<PutEntryResult>('PUT', `/entries/${encodePathSegments(path)}`, {
      body: { content, ...opts },
    }),
  remove: (path: string) =>
    apiRequest<{ path: string; commit_sha: string }>('DELETE', `/entries/${encodePathSegments(path)}`),
  move: (from: string, to: string) =>
    apiRequest<{ from: string; to: string; commit_sha: string }>('POST', '/entries/move', {
      body: { from, to },
    }),
}

export const foldersApi = {
  create: (path: string) =>
    apiRequest<{ path: string; commit_sha: string }>('POST', '/folders', { body: { path } }),
  remove: (path: string, recursive: boolean) =>
    apiRequest<{ path: string; commit_sha: string }>(
      'DELETE',
      `/folders/${encodePathSegments(path)}${recursive ? '?recursive=true' : ''}`,
    ),
}

export const historyApi = {
  list: (path: string, limit = 50, offset = 0) =>
    apiRequest<HistoryResult>('GET', `/entries/${encodePathSegments(path)}/history`, {
      query: { limit, offset },
    }),
  content: (path: string, sha: string) =>
    apiRequest<CommitDetail>('GET', `/entries/${encodePathSegments(path)}/history/${encodeURIComponent(sha)}`),
  diff: (path: string, from: string, to?: string) =>
    apiRequest<DiffResult>('GET', `/entries/${encodePathSegments(path)}/diff`, {
      query: { from, to },
    }),
  restore: (path: string, sha: string) =>
    apiRequest<PutEntryResult>('POST', `/entries/${encodePathSegments(path)}/restore`, {
      body: { sha },
    }),
}

export const searchApi = {
  search: (q: string, limit = 50) =>
    apiRequest<SearchResult>('GET', '/search', { query: { q, limit } }),
}
