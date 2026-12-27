/**
 * 统一 fetch 封装：
 * - 一律 credentials: 'include'（同源 cookie 会话）
 * - 非 GET 请求带 X-KB-Client: web
 * - 错误体统一 {"error":{"code","message","details"?}}，解析后抛 ApiError
 * - 401 触发全局 unauthorized 回调（清缓存 + 跳登录）
 */
import type { ConflictDetails } from './types'

export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details?: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }

  /** 409 冲突时解析 error.details 中的服务器内容与 etag */
  get conflictDetails(): ConflictDetails | null {
    const d = this.details as Partial<ConflictDetails> | undefined
    if (this.status === 409 && d && typeof d.content === 'string' && typeof d.etag === 'string') {
      return { content: d.content, etag: d.etag }
    }
    return null
  }
}

const STATUS_FALLBACK: Record<number, [string, string]> = {
  400: ['bad_request', '请求无效'],
  401: ['unauthorized', '未登录或会话已过期'],
  403: ['forbidden', '没有权限执行此操作'],
  404: ['not_found', '资源不存在'],
  409: ['conflict', '内容已被他人修改，请处理冲突'],
  413: ['too_large', '内容过大'],
  422: ['validation_error', '数据校验失败'],
  429: ['rate_limited', '操作过于频繁，请稍后再试'],
  500: ['server_error', '服务器错误'],
  502: ['bad_gateway', '网关错误'],
  503: ['unavailable', '服务暂不可用'],
}

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export interface RequestOptions {
  body?: unknown
  signal?: AbortSignal
  /** 查询串，值已由各 api 函数保证为字符串 */
  query?: Record<string, string | number | boolean | undefined>
}

type UnauthorizedHandler = () => void
let onUnauthorized: UnauthorizedHandler | null = null
export function setUnauthorizedHandler(h: UnauthorizedHandler | null): void {
  onUnauthorized = h
}

/** web_root（后端 KB_ROOT_PATH）子路径部署时的 base 前缀，由后端在 index.html 注入 */
export function kbBase(): string {
  return (globalThis as unknown as { __KB_BASE__?: string }).__KB_BASE__ ?? ''
}

function buildUrl(path: string, query?: RequestOptions['query']): string {
  let url = `${kbBase()}/api${path}`
  if (query) {
    const usp = new URLSearchParams()
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined) usp.set(k, String(v))
    }
    const qs = usp.toString()
    if (qs) url += `?${qs}`
  }
  return url
}

/** 用户空间相对路径 → URL 片段：每段 encodeURIComponent 后用 / 连接 */
export function encodePathSegments(relPath: string): string {
  return relPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/')
}

export async function apiRequest<T>(
  method: HttpMethod,
  path: string,
  opts: RequestOptions = {},
): Promise<T> {
  const headers: Record<string, string> = {}
  if (method !== 'GET') headers['X-KB-Client'] = 'web'
  let body: BodyInit | undefined
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.body)
  }

  let res: Response
  try {
    res = await fetch(buildUrl(path, opts.query), {
      method,
      credentials: 'include',
      headers,
      body,
      signal: opts.signal,
    })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e
    throw new ApiError(0, 'network_error', '网络请求失败，请检查连接')
  }

  if (res.status === 204) return undefined as T

  const text = await res.text()
  const parsed = await parseErrorOrJson(res, text)

  if (parsed === null && text) {
    throw new ApiError(res.status, 'invalid_response', '服务器返回了无法解析的响应')
  }
  return parsed as T
}

/** 统一错误解析：非 2xx 抛 ApiError（含 401 全局回调）；2xx 返回 JSON 或 null */
async function parseErrorOrJson(res: Response, text: string): Promise<unknown> {
  let parsed: unknown = null
  if (text) {
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = null
    }
  }
  if (!res.ok) {
    const errObj = (parsed as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error
    const fallback = STATUS_FALLBACK[res.status] ?? ['error', `请求失败（${res.status}）`]
    const code = errObj?.code ?? fallback[0]
    const message = errObj?.message ?? fallback[1]
    if (res.status === 401) onUnauthorized?.()
    throw new ApiError(res.status, code, message, errObj?.details)
  }
  return parsed
}

/** multipart 上传（备份导入等），错误处理与 apiRequest 一致 */
export async function apiUpload<T>(path: string, form: FormData, signal?: AbortSignal): Promise<T> {
  let res: Response
  try {
    res = await fetch(buildUrl(path), {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-KB-Client': 'web' },
      body: form,
      signal,
    })
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw e
    throw new ApiError(0, 'network_error', '网络请求失败，请检查连接')
  }
  const text = await res.text()
  const parsed = await parseErrorOrJson(res, text)
  if (parsed === null && text) {
    throw new ApiError(res.status, 'invalid_response', '服务器返回了无法解析的响应')
  }
  return parsed as T
}

/** 文件下载（blob + a.click），文件名优先取 Content-Disposition */
export async function apiDownload(path: string, fallbackName: string): Promise<void> {
  let res: Response
  try {
    res = await fetch(buildUrl(path), { method: 'GET', credentials: 'include' })
  } catch {
    throw new ApiError(0, 'network_error', '网络请求失败，请检查连接')
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    await parseErrorOrJson(res, text)
  }
  const blob = await res.blob()
  const cd = res.headers.get('Content-Disposition') ?? ''
  const name = /filename="?([^";]+)"?/.exec(cd)?.[1] ?? fallbackName
  const url = URL.createObjectURL(blob)
  try {
    const a = document.createElement('a')
    a.href = url
    a.download = name
    document.body.appendChild(a)
    a.click()
    a.remove()
  } finally {
    URL.revokeObjectURL(url)
  }
}
