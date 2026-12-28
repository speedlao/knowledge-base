/** 用户空间相对路径工具（'/' 连接，不含前导斜杠） */

export function splitPath(p: string): string[] {
  return p.split('/').filter(Boolean)
}

export function joinPath(...parts: string[]): string {
  return parts
    .flatMap((p) => splitPath(p))
    .join('/')
}

export function parentPath(p: string): string {
  const segs = splitPath(p)
  segs.pop()
  return segs.join('/')
}

export function basename(p: string): string {
  const segs = splitPath(p)
  return segs[segs.length - 1] ?? ''
}

/** 面向用户的展示名：条目隐藏 .md 后缀（服务端 PathGuard 保证仅条目可带 .md） */
export function displayBase(p: string): string {
  return basename(p).replace(/\.md$/i, '')
}

/** 收件箱虚拟目录（与后端 INBOX_VIRTUAL 同步） */
export const INBOX = '收件箱'
export function isInboxPath(p: string): boolean {
  return p === INBOX || p.startsWith(`${INBOX}/`)
}

export function ensureMd(name: string): string {
  return name.toLowerCase().endsWith('.md') ? name : `${name}.md`
}

/** 目录在前，名称按 casefold 排序（与服务端约定一致） */
export function sortTreeStats<T extends { type: string; name: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
    return caselessCompare(a.name, b.name)
  })
}

export function caselessCompare(a: string, b: string): number {
  const x = a.toLowerCase()
  const y = b.toLowerCase()
  if (x !== y) return x < y ? -1 : 1
  return a < b ? -1 : a > b ? 1 : 0
}
