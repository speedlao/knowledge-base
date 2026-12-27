/** 极简事件总线：布局层与子路由间通信（模式切换按钮、能力上报） */
type Handler = (payload: unknown) => void
const map = new Map<string, Set<Handler>>()

export function on(evt: string, h: Handler): () => void {
  let set = map.get(evt)
  if (!set) {
    set = new Set()
    map.set(evt, set)
  }
  set.add(h)
  return () => {
    set.delete(h)
  }
}

export function emit(evt: string, payload?: unknown): void {
  map.get(evt)?.forEach((h) => h(payload))
}

export const EVT_TOGGLE_MODE = 'kb:toggle-mode'
export const EVT_ENTRY_CAPS = 'kb:entry-caps'
/** 树结构变更前请求内容区落盘：{ prefix, done(ok) } */
export const EVT_ENSURE_SAVED = 'kb:ensure-saved'

export interface EntryCaps {
  hasPath: boolean
  canEdit: boolean
  saving: boolean
  mode: 'view' | 'edit'
}
