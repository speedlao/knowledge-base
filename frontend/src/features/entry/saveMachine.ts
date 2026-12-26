/** 保存状态机：EntryPane 的保存生命周期（纯函数，便于单测） */

export type SavePhase = 'clean' | 'dirty' | 'saving' | 'conflict' | 'error'
export type SaveKind = 'auto' | 'manual'

export interface SaveState {
  phase: SavePhase
  /** 最近一次保存成功的时间（本地 HH:mm:ss） */
  savedAt: string | null
  savingKind: SaveKind | null
  error: string | null
  /** 409 冲突时服务器侧内容与 etag */
  server: { content: string; etag: string } | null
}

export type SaveAction =
  | { type: 'edit' }
  | { type: 'saveStart'; kind: SaveKind }
  | { type: 'saveSuccess'; at: string }
  | { type: 'saveFailed'; message: string }
  | { type: 'conflict'; content: string; etag: string }
  | { type: 'resolveMine' }
  | { type: 'resolveServer'; at: string }
  | { type: 'reset' }

export const initialSaveState: SaveState = {
  phase: 'clean',
  savedAt: null,
  savingKind: null,
  error: null,
  server: null,
}

export function saveReducer(s: SaveState, a: SaveAction): SaveState {
  switch (a.type) {
    case 'edit':
      // 冲突/错误期间继续编辑 → 回到脏态
      if (s.phase === 'dirty') return s
      return { ...s, phase: 'dirty', error: null }
    case 'saveStart':
      return { ...s, phase: 'saving', savingKind: a.kind, error: null }
    case 'saveSuccess':
      return { phase: 'clean', savedAt: a.at, savingKind: null, error: null, server: null }
    case 'saveFailed':
      return { ...s, phase: 'error', savingKind: null, error: a.message }
    case 'conflict':
      return { ...s, phase: 'conflict', savingKind: null, server: { content: a.content, etag: a.etag } }
    case 'resolveMine':
      return { ...s, phase: 'saving', savingKind: 'manual' }
    case 'resolveServer':
      return { phase: 'clean', savedAt: a.at, savingKind: null, error: null, server: null }
    case 'reset':
      return initialSaveState
  }
}

export function timeStr(): string {
  return new Date().toLocaleTimeString('zh-CN', { hour12: false })
}
