import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { entriesApi } from '../../shared/api/api'
import { ApiError } from '../../shared/api/client'
import type { EntryDetail } from '../../shared/api/types'
import { Button, Center, EmptyState, Spinner } from '../../shared/ui/bits'
import { Icon } from '../../shared/ui/icons'
import { useToast } from '../../shared/ui/Toast'
import { useTheme } from '../../app/theme'
import { EVT_ENTRY_CAPS, EVT_ENSURE_SAVED, EVT_TOGGLE_MODE, emit, on, type EntryCaps } from '../../shared/lib/bus'
import { CodeEditor, type FocusLine } from './CodeEditor'
import { ConflictDialog } from './ConflictDialog'
import { ShareDialog } from '../share/ShareDialog'
import { MarkdownView, Toc, type TocItem } from './MarkdownView'
import { initialSaveState, saveReducer, timeStr, type SaveKind } from './saveMachine'
import { isInboxPath } from '../../shared/lib/paths'
import { queryClient } from '../../app/providers'

interface Draft {
  content: string
  etag: string | null
}

/** 主界面右侧内容区：entry 的 view / edit 双形态 + 保存闭环 */
export function EntryArea() {
  const [sp, setSp] = useSearchParams()
  const path = sp.get('path') ?? ''
  const mode: 'view' | 'edit' = sp.get('mode') === 'edit' ? 'edit' : 'view'
  const line = Number(sp.get('line') ?? '') || 0

  const { isDark } = useTheme()
  const { push } = useToast()
  const navigate = useNavigate()

  const entryQ = useQuery({
    queryKey: ['entry', path],
    queryFn: () => entriesApi.get(path),
    enabled: !!path,
    retry: (count, err) => (err instanceof ApiError && (err.status === 404 || err.status === 403) ? false : count < 1),
  })

  const [save, dispatch] = useReducer(saveReducer, initialSaveState)
  const [conflictOpen, setConflictOpen] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [tick, setTick] = useState(0)
  const [headings, setHeadings] = useState<TocItem[]>([])

  // 打开收件箱条目即已读（后端 GET 顺带清未读）→ 刷新树角标
  useEffect(() => {
    if (entryQ.data && isInboxPath(path)) queryClient.invalidateQueries({ queryKey: ['tree'] })
  }, [entryQ.data, path])

  const [fontZoom, setFontZoom] = useState(() => {
    const v = Number(localStorage.getItem('kb:fontzoom'))
    if (v >= 60 && v <= 200) return v
    // mobile 屏幕窄，默认字号收小 10%，行数更从容
    return window.matchMedia('(max-width: 767px)').matches ? 90 : 100
  })
  const applyZoom = useCallback((v: number) => {
    const clamped = Math.min(200, Math.max(60, v))
    setFontZoom(clamped)
    localStorage.setItem('kb:fontzoom', String(clamped))
  }, [])
  const scrollRef = useRef<HTMLDivElement>(null)

  const drafts = useRef(new Map<string, Draft>())
  const dirty = useRef(new Set<string>())
  const savePhaseRef = useRef(save.phase)
  savePhaseRef.current = save.phase

  const replaceMode = useCallback(
    (m: 'view' | 'edit') => {
      setSp(
        (prev) => {
          const n = new URLSearchParams(prev)
          n.set('mode', m)
          n.delete('line')
          return n
        },
        { replace: true },
      )
    },
    [setSp],
  )

  const doSave = useCallback(
    async (p: string, opts: { force?: boolean; kind: SaveKind; silent?: boolean }): Promise<boolean> => {
      const d = drafts.current.get(p)
      if (!d || !dirty.current.has(p)) return true
      dispatch({ type: 'saveStart', kind: opts.kind })
      try {
        const res = await entriesApi.put(p, d.content, opts.force ? {} : d.etag ? { base_etag: d.etag } : {})
        d.etag = res.etag
        dirty.current.delete(p)
        dispatch({ type: 'saveSuccess', at: timeStr() })
        queryClient.invalidateQueries({ queryKey: ['tree'] })
        queryClient.setQueryData<EntryDetail>(['entry', p], (old) =>
          old
            ? {
                ...old,
                content: d.content,
                etag: res.etag,
                mtime: res.mtime,
                size: new TextEncoder().encode(d.content).length,
              }
            : old,
        )
        return true
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          const cd = e.conflictDetails
          if (cd) {
            dispatch({ type: 'conflict', content: cd.content, etag: cd.etag })
            setConflictOpen(true)
          } else {
            dispatch({ type: 'saveFailed', message: e.message })
          }
        } else {
          const msg = e instanceof ApiError ? e.message : '保存失败，请重试'
          dispatch({ type: 'saveFailed', message: msg })
          if (!opts.silent) push(msg, 'error')
        }
        return false
      }
    },
    [push],
  )

  // 进入编辑态时用缓存内容初始化草稿（非脏时才覆盖）
  useEffect(() => {
    const data = entryQ.data
    if (!path || !data || dirty.current.has(path)) return
    drafts.current.set(path, { content: data.content, etag: data.etag })
    setTick((t) => t + 1)
  }, [entryQ.data, path])

  // 停止输入 3s 自动保存
  useEffect(() => {
    if (mode !== 'edit' || save.phase !== 'dirty' || !path) return
    const t = window.setTimeout(() => {
      void doSave(path, { kind: 'auto', silent: true })
    }, 3000)
    return () => window.clearTimeout(t)
  }, [mode, save.phase, path, tick, doSave])

  // 切换文件：先落盘旧文件，再重置状态机
  const prevPathRef = useRef(path)
  useEffect(() => {
    const prev = prevPathRef.current
    if (prev === path) return
    prevPathRef.current = path
    dispatch({ type: 'reset' })
    setConflictOpen(false)
    if (prev && dirty.current.has(prev)) void doSave(prev, { kind: 'auto', silent: true })
  }, [path, doSave])

  // 有未保存内容时拦截关闭页面
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (dirty.current.size > 0) e.preventDefault()
    }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [])

  const toggleMode = useCallback(async () => {
    if (!path) return
    if (mode === 'view') {
      if (entryQ.isError || entryQ.isPending) return
      replaceMode('edit')
    } else {
      if (savePhaseRef.current === 'saving') return
      // 进入 view 前必须先落盘
      if (dirty.current.has(path)) {
        const ok = await doSave(path, { kind: 'manual' })
        if (!ok) return
      }
      replaceMode('view')
    }
  }, [path, mode, entryQ.isError, entryQ.isPending, replaceMode, doSave])

  // 顶栏按钮 ⇄ 内容区通信
  useEffect(() => on(EVT_TOGGLE_MODE, () => void toggleMode()), [toggleMode])

  // 树移动/重命名打开中的（或包含它的）路径前，先把相关未保存内容落盘
  useEffect(
    () =>
      on(EVT_ENSURE_SAVED, (payload) => {
        const { prefix, done } = payload as { prefix: string; done: (ok: boolean) => void }
        const affected = [...dirty.current].filter((d) => d === prefix || d.startsWith(`${prefix}/`))
        if (affected.length === 0) {
          done(true)
          return
        }
        void Promise.all(affected.map((d) => doSave(d, { kind: 'auto', silent: true }))).then((rs) =>
          done(rs.every(Boolean)),
        )
      }),
    [doSave],
  )
  useEffect(() => {
    const caps: EntryCaps = {
      hasPath: !!path,
      canEdit: !!path && !entryQ.isError && !entryQ.isPending,
      saving: save.phase === 'saving',
      mode,
    }
    emit(EVT_ENTRY_CAPS, caps)
  }, [path, entryQ.isError, entryQ.isPending, save.phase, mode])

  const draft = path ? drafts.current.get(path) : undefined

  const onEdit = useCallback(
    (content: string) => {
      if (!path) return
      const d = drafts.current.get(path) ?? { content, etag: entryQ.data?.etag ?? null }
      d.content = content
      drafts.current.set(path, d)
      dirty.current.add(path)
      dispatch({ type: 'edit' })
      setTick((t) => t + 1)
    },
    [path, entryQ.data?.etag],
  )

  const resolveMine = async () => {
    const ok = await doSave(path, { force: true, kind: 'manual' })
    if (ok) {
      setConflictOpen(false)
      push('已用本地内容覆盖保存', 'success')
    }
  }

  const resolveServer = () => {
    const srv = save.server
    if (!srv) return
    drafts.current.set(path, { content: srv.content, etag: srv.etag })
    dirty.current.delete(path)
    queryClient.setQueryData<EntryDetail>(['entry', path], (old) =>
      old ? { ...old, content: srv.content, etag: srv.etag } : old,
    )
    dispatch({ type: 'resolveServer', at: timeStr() })
    setConflictOpen(false)
  }

  const focusLine: FocusLine | null = useMemo(
    () => (mode === 'edit' && line > 0 ? { line, token: Date.now() } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [path, line, mode],
  )

  const createHere = () => {
    // 乐观写入空内容，使 query 脱离 404 错误态，编辑器可立即挂载
    queryClient.setQueryData<EntryDetail>(['entry', path], {
      path,
      content: '',
      etag: '',
      size: 0,
      mtime: '',
      last_commit: null,
    })
    drafts.current.set(path, { content: '', etag: null })
    dirty.current.add(path)
    dispatch({ type: 'edit' })
    replaceMode('edit')
  }

  // ── 渲染 ──
  if (!path) {
    return (
      <EmptyState
        icon="📒"
        title="从左侧目录选择一个条目"
        hint="或点击目录面板右上角的「＋ 条目」新建；移动端点击左上角 ☰ 打开目录"
      />
    )
  }

  if (entryQ.isPending) {
    return (
      <Center>
        <Spinner className="h-6 w-6" />
      </Center>
    )
  }

  if (entryQ.isError) {
    const is404 = entryQ.error instanceof ApiError && entryQ.error.status === 404
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <div className="text-4xl">{is404 ? '📄' : '⚠️'}</div>
        <div className="text-sm font-medium">{is404 ? '条目不存在' : '加载失败'}</div>
        <div className="max-w-md text-xs text-zinc-500">
          <div className="break-all">{path}</div>
          {!is404 && <div className="mt-1">{entryQ.error?.message}</div>}
        </div>
        <div className="flex gap-2">
          <Button onClick={() => void entryQ.refetch()}>重试</Button>
          {is404 && (
            <Button variant="primary" onClick={createHere}>
              新建此条目
            </Button>
          )}
        </div>
      </div>
    )
  }

  const data = entryQ.data!
  const metaBar = (
    <div className="flex h-10 shrink-0 items-center gap-2 border-b border-zinc-200 bg-zinc-50/60 px-3 text-xs text-zinc-500 dark:border-zinc-800 dark:bg-zinc-900/40">
      {data.last_commit ? (
        <span className="min-w-0 truncate">
          最近提交：<span className="font-medium text-zinc-600 dark:text-zinc-300">{data.last_commit.author}</span>
          <span className="mx-1 opacity-50">·</span>
          <span className="font-mono">{data.last_commit.date?.slice(0, 19).replace('T', ' ')}</span>
          <span className="mx-1 opacity-50">·</span>
          <span className="opacity-80">{data.last_commit.message}</span>
        </span>
      ) : (
        <span>暂无提交记录</span>
      )}
      <div className="flex-1" />
      {mode === 'view' && (
        <div className="flex shrink-0 items-center">
          <button
            className="flex items-center justify-center rounded-lg px-2 py-1.5 text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800"
            onClick={() => applyZoom(fontZoom - 10)}
            disabled={fontZoom <= 60}
            title="缩小内容"
            aria-label="缩小内容"
          >
            <span className="text-[10px] font-semibold">A</span>
            <span className="text-sm leading-none">−</span>
          </button>
          {fontZoom !== 100 && (
            <button
              className="rounded-lg px-1.5 py-1 text-[11px] tabular-nums text-indigo-600 hover:bg-zinc-200/60 dark:text-indigo-400 dark:hover:bg-zinc-800"
              onClick={() => applyZoom(100)}
              title="重置为 100%"
            >
              {fontZoom}%
            </button>
          )}
          <button
            className="flex items-center justify-center rounded-lg px-2 py-1.5 text-zinc-500 hover:bg-zinc-200/60 dark:hover:bg-zinc-800"
            onClick={() => applyZoom(fontZoom + 10)}
            disabled={fontZoom >= 200}
            title="放大内容"
            aria-label="放大内容"
          >
            <span className="text-[13px] font-semibold">A</span>
            <span className="text-sm leading-none">+</span>
          </button>
        </div>
      )}
      <button
        onClick={() => setSharing(true)}
        className="kb-touch flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 hover:bg-zinc-200/60 dark:hover:bg-zinc-800"
      >
        <Icon name="share" size={14} />
        分享
      </button>
      <button
        onClick={() => navigate(`/h/${encodeURIComponent(path)}`)}
        className="kb-touch flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-2 py-1 hover:bg-zinc-200/60 dark:hover:bg-zinc-800"
      >
        <Icon name="history" size={14} />
        历史
      </button>
    </div>
  )

  if (mode === 'view') {
    return (
      <div className="flex h-full min-h-0 flex-col">
        {metaBar}
        <div className="flex min-h-0 flex-1">
          <Toc items={headings} containerRef={scrollRef} className="hidden w-56 shrink-0 bg-zinc-50/40 dark:bg-zinc-900/20 lg:block" />
          <div ref={scrollRef} className="kb-scroll min-w-0 flex-1 overflow-auto" style={{ '--kb-zoom': fontZoom / 100 } as CSSProperties}>
            <div className="mx-auto max-w-3xl pb-24">
              <MarkdownView content={data.content} onHeadings={setHeadings} />
            </div>
          </div>
        </div>
        {sharing && <ShareDialog path={path} onClose={() => setSharing(false)} />}
      </div>
    )
  }

  // edit 形态
  if (!draft) {
    return (
      <Center>
        <Spinner className="h-6 w-6" />
      </Center>
    )
  }

  const lines = draft.content ? draft.content.split('\n').length : 1
  const chars = draft.content.length

  const status = (() => {
    switch (save.phase) {
      case 'dirty':
        return { text: '● 未保存', cls: 'text-amber-600 dark:text-amber-400' }
      case 'saving':
        return { text: save.savingKind === 'auto' ? '自动保存中…' : '保存中…', cls: 'text-indigo-600 dark:text-indigo-400' }
      case 'conflict':
        return { text: '⚠ 存在冲突', cls: 'text-rose-600 dark:text-rose-400' }
      case 'error':
        return { text: `✕ 保存失败：${save.error ?? '未知错误'}`, cls: 'text-rose-600 dark:text-rose-400' }
      default:
        return {
          text: save.savedAt ? `✓ 已保存 ${save.savedAt}` : '✓ 已同步',
          cls: 'text-emerald-600 dark:text-emerald-400',
        }
    }
  })()

  return (
    <div className="flex h-full min-h-0 flex-col">
      {metaBar}
      <CodeEditor
        key={path}
        value={draft.content}
        onChange={onEdit}
        onSave={(kind) => void doSave(path, { kind })}
        isDark={isDark}
        focusLine={focusLine}
      />
      <div className="flex h-10 shrink-0 items-center gap-3 border-t border-zinc-200 bg-zinc-50 px-3 text-xs dark:border-zinc-800 dark:bg-zinc-900">
        <span className={status.cls}>{status.text}</span>
        <div className="flex-1" />
        <span className="text-zinc-400">
          行 {lines} · 字符 {chars}
        </span>
        <button
          onClick={() => void doSave(path, { kind: 'manual' })}
          disabled={save.phase === 'saving' || (!dirty.current.has(path) && save.phase !== 'error')}
          className="kb-touch rounded-lg px-2 py-1 text-zinc-600 hover:bg-zinc-200/60 disabled:opacity-40 dark:text-zinc-300 dark:hover:bg-zinc-800"
        >
          保存 (Ctrl+S)
        </button>
      </div>
      {conflictOpen && save.server && (
        <ConflictDialog
          localContent={draft.content}
          conflict={{ content: save.server.content, etag: save.server.etag }}
          onOverwrite={() => void resolveMine()}
          onAdopt={resolveServer}
          onClose={() => setConflictOpen(false)}
        />
      )}
      {sharing && <ShareDialog path={path} onClose={() => setSharing(false)} />}
    </div>
  )
}
