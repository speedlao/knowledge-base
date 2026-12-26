import { describe, expect, it } from 'vitest'
import { initialSaveState, saveReducer, type SaveState } from './saveMachine'

const clean: SaveState = { ...initialSaveState, phase: 'clean', savedAt: '10:00:00' }

describe('保存状态机 saveReducer', () => {
  it('编辑 → dirty；重复编辑保持 dirty', () => {
    expect(saveReducer(clean, { type: 'edit' }).phase).toBe('dirty')
    const d = saveReducer(clean, { type: 'edit' })
    expect(saveReducer(d, { type: 'edit' })).toBe(d)
  })

  it('保存中 → 成功后 saved 且清空错误/冲突', () => {
    let s = saveReducer(clean, { type: 'edit' })
    s = saveReducer(s, { type: 'saveStart', kind: 'auto' })
    expect(s.phase).toBe('saving')
    expect(s.savingKind).toBe('auto')
    s = saveReducer(s, { type: 'saveSuccess', at: '10:01:00' })
    expect(s.phase).toBe('clean')
    expect(s.savedAt).toBe('10:01:00')
    expect(s.savingKind).toBeNull()
  })

  it('409 → conflict 携带服务器内容与 etag', () => {
    let s = saveReducer(clean, { type: 'edit' })
    s = saveReducer(s, { type: 'saveStart', kind: 'manual' })
    s = saveReducer(s, { type: 'conflict', content: 'server', etag: 'e9' })
    expect(s.phase).toBe('conflict')
    expect(s.server).toEqual({ content: 'server', etag: 'e9' })
  })

  it('以我的覆盖 → saving；采用服务器 → clean 且清 server', () => {
    let s: SaveState = { ...initialSaveState, phase: 'conflict', server: { content: 'srv', etag: 'e2' } }
    s = saveReducer(s, { type: 'resolveMine' })
    expect(s.phase).toBe('saving')
    s = saveReducer(s, { type: 'saveSuccess', at: '10:02:00' })
    expect(s.phase).toBe('clean')

    s = { ...initialSaveState, phase: 'conflict', server: { content: 'srv', etag: 'e2' } }
    s = saveReducer(s, { type: 'resolveServer', at: '10:03:00' })
    expect(s.phase).toBe('clean')
    expect(s.server).toBeNull()
    expect(s.savedAt).toBe('10:03:00')
  })

  it('保存失败 → error；继续编辑 → dirty；reset → 初始态', () => {
    let s = saveReducer(clean, { type: 'edit' })
    s = saveReducer(s, { type: 'saveStart', kind: 'auto' })
    s = saveReducer(s, { type: 'saveFailed', message: '网络错误' })
    expect(s.phase).toBe('error')
    expect(s.error).toBe('网络错误')
    s = saveReducer(s, { type: 'edit' })
    expect(s.phase).toBe('dirty')
    expect(saveReducer(s, { type: 'reset' })).toEqual(initialSaveState)
  })
})
