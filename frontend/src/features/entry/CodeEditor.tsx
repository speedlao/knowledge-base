import { useEffect, useRef } from 'react'
import { EditorState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { markdown } from '@codemirror/lang-markdown'
import { basicSetup } from 'codemirror'

export interface FocusLine {
  line: number
  token: number
}

interface CodeEditorProps {
  /** 初始内容；后续以内部文档为准（外部强制替换时同步，如冲突采用服务器版） */
  value: string
  onChange: (v: string) => void
  onSave: (kind: 'manual') => void
  isDark: boolean
  focusLine?: FocusLine | null
}

export function CodeEditor({ value, onChange, onSave, isDark, focusLine }: CodeEditorProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const cbRef = useRef({ onChange, onSave })
  cbRef.current = { onChange, onSave }
  const initialRef = useRef(value)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const theme = EditorView.theme(
      {
        '&': { height: '100%', fontSize: '14px', backgroundColor: isDark ? '#09090b' : '#ffffff' },
        '.cm-scroller': {
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
          lineHeight: '1.65',
        },
        '.cm-gutters': { backgroundColor: 'transparent', border: 'none', color: isDark ? '#52525b' : '#a1a1aa' },
        '.cm-activeLine': { backgroundColor: isDark ? 'rgba(161,161,170,0.07)' : 'rgba(63,63,70,0.05)' },
        '.cm-activeLineGutter': { backgroundColor: 'transparent' },
        '.cm-content': { caretColor: isDark ? '#e4e4e7' : '#18181b' },
      },
      { dark: isDark },
    )

    const state = EditorState.create({
      doc: initialRef.current,
      extensions: [
        basicSetup,
        markdown(),
        EditorView.lineWrapping,
        theme,
        keymap.of([
          {
            key: 'Mod-s',
            preventDefault: true,
            run: () => {
              cbRef.current.onSave('manual')
              return true
            },
          },
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) cbRef.current.onChange(update.state.doc.toString())
        }),
      ],
    })
    const view = new EditorView({ state, parent: host })
    viewRef.current = view
    return () => {
      view.destroy()
      viewRef.current = null
    }
    // 主题切换需重建视图；初始内容仅挂载时读取（父级用 key=path 重挂载切换文件）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDark])

  // 外部替换内容（冲突解决「采用服务器版」）
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const current = view.state.doc.toString()
    if (value !== current) {
      view.dispatch({ changes: { from: 0, to: current.length, insert: value } })
      view.focus()
    }
  }, [value])

  // 跳转到指定行（搜索结果带行号）
  useEffect(() => {
    if (!focusLine) return
    const view = viewRef.current
    if (!view) return
    const line = Math.min(Math.max(1, focusLine.line), view.state.doc.lines)
    const l = view.state.doc.line(line)
    view.dispatch({
      selection: { anchor: l.from },
      effects: EditorView.scrollIntoView(l.from, { y: 'center' }),
    })
    view.focus()
  }, [focusLine])

  return <div ref={hostRef} className="kb-editor min-h-0 flex-1" />
}
