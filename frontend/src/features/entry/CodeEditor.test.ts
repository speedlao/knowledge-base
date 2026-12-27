import { describe, expect, it } from 'vitest'
import { EditorState } from '@codemirror/state'
import { indentUnit } from '@codemirror/language'
import { planSmartTab } from './CodeEditor'

function makeState(doc: string, anchor: number, head = anchor): EditorState {
  return EditorState.create({
    doc,
    selection: { anchor, head },
    extensions: [EditorState.tabSize.of(4), indentUnit.of('    ')],
  })
}

describe('smart tab（一律插入空格，绝无制表符）', () => {
  it('行中光标：补空格到下一个制表位', () => {
    const plan = planSmartTab(makeState('abcd', 2)) // "ab|cd"
    expect(plan).toEqual({ kind: 'insert', text: '  ' }) // 2 → 制表位 4，补 2
  })

  it('行中光标：恰在制表位时补满一格', () => {
    const plan = planSmartTab(makeState('abcd', 4)) // "abcd|"
    expect(plan).toEqual({ kind: 'insert', text: '    ' }) // 4 → 制表位 8
  })

  it('行首缩进区：走缩进规则', () => {
    expect(planSmartTab(makeState('# 标题\n- 项', '# 标题\n'.length))).toEqual({ kind: 'indent' })
    // 已有缩进空格内也视为缩进区
    expect(planSmartTab(makeState('  x', 2))).toEqual({ kind: 'indent' })
  })

  it('有选区：走块缩进', () => {
    expect(planSmartTab(makeState('aaa\nbbb', 0, 7))).toEqual({ kind: 'indent' })
  })

  it('insert 计划落文档后只含空格', () => {
    const s = makeState('ab', 2)
    const plan = planSmartTab(s)
    expect(plan?.kind).toBe('insert')
    if (plan?.kind === 'insert') {
      const next = s.update(s.replaceSelection(plan.text)).state
      expect(next.doc.toString()).toBe('ab  ')
      expect(next.doc.toString()).not.toContain('\t')
    }
  })
})
