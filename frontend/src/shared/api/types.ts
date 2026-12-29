export interface UserInfo {
  username: string
  is_admin: boolean
}

export interface AdminUser {
  username: string
  is_admin: boolean
  is_active: boolean
  created_at: string
}

export interface TreeEntryStat {
  name: string
  path: string
  type: 'entry'
  size: number
  mtime: string
  /** 收件箱副本未读（分享到达且未打开） */
  unread?: boolean
}

export interface TreeDirStat {
  name: string
  path: string
  type: 'dir'
  children: TreeStat[]
  /** 系统目录标记（v1.1：'inbox' = 收件箱，菜单裁剪依据） */
  system?: 'inbox'
  /** 收件箱子树未读合计 */
  unread?: number
}

export type TreeStat = TreeEntryStat | TreeDirStat

export interface CommitInfo {
  sha: string
  author: string
  date: string
  message: string
}

export interface EntryDetail {
  path: string
  content: string
  etag: string
  size: number
  mtime: string
  last_commit: CommitInfo | null
}

export interface PutEntryResult {
  path: string
  etag: string
  commit_sha: string
  mtime: string
}

export interface ConflictDetails {
  content: string
  etag: string
}

export interface HistoryResult {
  commits: CommitInfo[]
}

export interface CommitDetail extends CommitInfo {
  content: string
}

export interface DiffResult {
  diff: string
}

export interface SearchMatch {
  path: string
  line?: number
  preview: string
}

export interface SearchResult {
  query: string
  matches: SearchMatch[]
  truncated: boolean
}
