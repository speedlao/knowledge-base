import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { entriesApi, foldersApi, treeApi } from '../../shared/api/api'
import type { TreeStat } from '../../shared/api/types'
import { caselessCompare, ensureMd, parentPath, basename, displayBase, isInboxPath } from '../../shared/lib/paths'
import { ContextMenu, type MenuState } from '../../shared/ui/Menu'
import { ShareDialog } from '../share/ShareDialog'
import { ConfirmDialog, PromptDialog } from '../../shared/ui/Modal'
import { Icon, IconRefresh, IconTrash } from '../../shared/ui/icons'
import { MoveDialog } from './MoveDialog'
import { Button, EmptyState, Spinner } from '../../shared/ui/bits'
import { useToast } from '../../shared/ui/Toast'
import { ApiError } from '../../shared/api/client'
import { EVT_ENSURE_SAVED, emit } from '../../shared/lib/bus'

interface Props {
  activePath: string | null
  onOpen: (path: string) => void
  /** 删除了当前打开的条目（或其所在目录）后回到"无打开条目"态 */
  onCloseEntry: () => void
  onOpenEdit: (path: string) => void
  onOpenHistory: (path: string) => void
  /** 移动/重命名命中打开中的路径后，内容区重新打开新路径 */
  onReopen: (path: string) => void
}

type DialogState =
  | null
  | { kind: 'new-entry'; dir: string }
  | { kind: 'new-folder'; dir: string }
  | { kind: 'rename'; path: string }
  | { kind: 'move'; path: string; isDir: boolean }
  | { kind: 'delete-entry'; path: string }
  | { kind: 'delete-dir'; path: string }
  | { kind: 'share'; path: string }

const NAME_BAD = /[\\/:*?"<>|\x00-\x1f]/

function validateName(v: string): string | null {
  if (NAME_BAD.test(v)) return '包含非法字符'
  if (v.startsWith('.')) return '不能以 . 开头'
  return null
}

export function TreePanel({ activePath, onOpen, onCloseEntry, onOpenEdit, onOpenHistory, onReopen }: Props) {
  const qc = useQueryClient()
  const { push } = useToast()
  // 展开态持久化：mobile 打开条目会整屏卸载树组件，返回时从缓存恢复（跨刷新同理）
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem('kb-tree-expanded')
      return raw ? new Set<string>(JSON.parse(raw) as string[]) : new Set()
    } catch {
      return new Set()
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('kb-tree-expanded', JSON.stringify([...expanded]))
    } catch {
      /* 存储满等异常忽略，仅失去持久化 */
    }
  }, [expanded])
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [dialog, setDialog] = useState<DialogState>(null)
  const longPress = useRef<number | null>(null)
  // 当前选中（高亮）：目录直接选中；文件隐式代表其所属目录；null = 未选中（即根）
  const [selected, setSelected] = useState<{ path: string; isDir: boolean } | null>(null)
  const defaultDir = () => (!selected ? '' : selected.isDir ? selected.path : parentPath(selected.path))

  // 外部打开条目（搜索/面包屑/新建等）→ 选中跟随；树内点击空白取消选中不改 activePath，故不被覆盖
  const prevActive = useRef(activePath)
  useEffect(() => {
    if (activePath !== prevActive.current) {
      prevActive.current = activePath
      setSelected(activePath ? { path: activePath, isDir: false } : null)
    }
  }, [activePath])

  // 30s 轮询：新分享到达时未读角标自动浮现
  const tree = useQuery({ queryKey: ['tree'], queryFn: treeApi.get, refetchInterval: 30_000 })

  const invalidateTree = () => qc.invalidateQueries({ queryKey: ['tree'] })
  const onError = (e: unknown) => push(e instanceof ApiError ? e.message : '操作失败', 'error')

  const mut = useMutation({
    mutationFn: async (fn: () => Promise<unknown>) => fn(),
    onError,
    onSuccess: () => {
      invalidateTree()
      // 结构变化后 entry / 历史 / 搜索缓存全部作废
      qc.invalidateQueries({ queryKey: ['entry'] })
      qc.invalidateQueries({ queryKey: ['history'] })
      qc.invalidateQueries({ queryKey: ['history-content'] })
      qc.invalidateQueries({ queryKey: ['history-diff'] })
    },
  })

  /** 移动/重命名统一入口：打开中的路径受影响时先落盘，成功后把内容区导航到新路径 */
  const performMove = (from: string, to: string) => {
    if (from === to) {
      setDialog(null)
      return
    }
    const openAffected = !!activePath && (activePath === from || activePath.startsWith(`${from}/`))
    const run = () =>
      mut.mutate(() => entriesApi.move(from, to), {
        onSuccess: () => {
          setDialog(null)
          if (openAffected && activePath) onReopen(to + activePath.slice(from.length))
        },
      })
    if (!openAffected) {
      run()
      return
    }
    emit(EVT_ENSURE_SAVED, {
      prefix: from,
      done: (ok: boolean) => {
        if (ok) run()
        else push('已中止：未保存内容保存失败，请先处理后再操作', 'error')
      },
    })
  }

  const toggle = (p: string) => {
    setExpanded((s) => {
      const n = new Set(s)
      if (n.has(p)) n.delete(p)
      else n.add(p)
      return n
    })
  }

  // 展开选中项的所有祖先
  useEffect(() => {
    if (!activePath) return
    setExpanded((s) => {
      const n = new Set(s)
      const segs = activePath.split('/')
      let acc = ''
      for (let i = 0; i < segs.length - 1; i++) {
        acc = acc ? `${acc}/${segs[i]}` : segs[i]
        n.add(acc)
      }
      return n
    })
  }, [activePath])

  const openMenu = (e: { clientX: number; clientY: number }, node: TreeStat) => {
    const inboxOwned = isInboxPath(node.path)
    // 系统收件箱节点：无任何菜单动作（design-v1.1 §4/§8）
    if ('system' in node && node.system === 'inbox') return
    const items =
      node.type === 'entry'
        ? [
            { label: '打开', onClick: () => onOpen(node.path) },
            { label: '编辑', onClick: () => onOpenEdit(node.path) },
            { label: '历史版本', onClick: () => onOpenHistory(node.path) },
            // 收件箱副本禁止重命名（发件人层级语义不可篡改），且不允许新建
            ...(inboxOwned ? [] : [{ label: '重命名…', onClick: () => setDialog({ kind: 'rename', path: node.path }) }]),
            { label: '移动到…', onClick: () => setDialog({ kind: 'move', path: node.path, isDir: false }) },
            { label: '分享…', onClick: () => setDialog({ kind: 'share', path: node.path }) },
            { label: '删除', danger: true, onClick: () => setDialog({ kind: 'delete-entry', path: node.path }) },
          ]
        : inboxOwned
          ? // 发件人层级：仅整体删除（批量清理），禁新建/重命名/移动
            [{ label: '删除目录', danger: true, onClick: () => setDialog({ kind: 'delete-dir', path: node.path }) }]
        : [
            { label: '新建条目…', onClick: () => setDialog({ kind: 'new-entry', dir: node.path }) },
            { label: '新建目录…', onClick: () => setDialog({ kind: 'new-folder', dir: node.path }) },
            { label: '重命名…', onClick: () => setDialog({ kind: 'rename', path: node.path }) },
            { label: '移动到…', onClick: () => setDialog({ kind: 'move', path: node.path, isDir: true }) },
            { label: '删除目录', danger: true, onClick: () => setDialog({ kind: 'delete-dir', path: node.path }) },
          ]
    setSelected({ path: node.path, isDir: node.type === 'dir' })
    setMenu({ x: e.clientX, y: e.clientY, items })
  }

  const renderNodes = (nodes: TreeStat[], depth: number) => {
    const sorted = [...nodes].sort((a, b) => {
      // 系统收件箱恒置本层末位（design-v1.1：系统目录不抢占工作区首位）
      const aIn = 'system' in a && a.system === 'inbox'
      const bIn = 'system' in b && b.system === 'inbox'
      if (aIn !== bIn) return aIn ? 1 : -1
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
      return caselessCompare(a.name, b.name)
    })
    return sorted.map((node) => (
      (() => {
      const isSel = selected?.path === node.path
      const isActive = activePath === node.path
      // 选中/当前行整体反色：文字与图标继承行色，普通行才上分级色
      const textCls =
        isSel || isActive
          ? 'truncate'
          : node.type === 'dir'
            ? 'truncate font-medium text-zinc-800 dark:text-zinc-100'
            : node.unread
              ? 'truncate font-medium text-zinc-900 dark:text-zinc-50'
              : 'truncate text-zinc-600 dark:text-zinc-400'
      const iconCls =
        isSel || isActive
          ? 'shrink-0 opacity-90'
          : node.type === 'dir'
            ? 'shrink-0 text-amber-500'
            : 'shrink-0 text-indigo-400'
      return (
      <div key={node.path}>
        <div
          className={
            'flex cursor-pointer select-none items-center gap-1 rounded py-1.5 pr-2 text-sm ' +
            (isSel
              ? 'bg-indigo-600 text-white'
              : isActive
                ? 'bg-indigo-100 text-indigo-900 dark:bg-indigo-950 dark:text-indigo-200'
                : 'hover:bg-zinc-100 dark:hover:bg-zinc-800')
          }
          style={{ paddingLeft: 8 + depth * 14 }}
          onClick={() => {
            if (node.type === 'dir') {
              // 首次点击 = 选中并展开；对已选中目录再点击 = 折叠/展开切换
              if (selected?.path !== node.path) {
                setSelected({ path: node.path, isDir: true })
                setExpanded((s) => (s.has(node.path) ? s : new Set(s).add(node.path)))
              } else {
                toggle(node.path)
              }
            } else {
              setSelected({ path: node.path, isDir: false })
              onOpen(node.path)
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault()
            openMenu(e, node)
          }}
          onTouchStart={(e) => {
            const t = e.touches[0]
            longPress.current = window.setTimeout(() => openMenu({ clientX: t.clientX, clientY: t.clientY }, node), 600)
          }}
          onTouchEnd={() => {
            if (longPress.current) window.clearTimeout(longPress.current)
          }}
          onTouchMove={() => {
            if (longPress.current) window.clearTimeout(longPress.current)
          }}
        >
          <span className="flex w-7 shrink-0 items-center justify-center">
            {node.type === 'dir' ? (
              <>
                <span className="w-2.5 text-[10px] leading-none opacity-50">
                  {expanded.has(node.path) ? '▾' : '▸'}
                </span>
                {'system' in node && node.system === 'inbox' ? (
                  <span className="text-[13px] leading-none">📥</span>
                ) : (
                  <Icon name="folder" size={13} className={iconCls} />
                )}
              </>
            ) : (
              <>
                <span className="w-2.5" />
                <Icon name="file" size={13} className={iconCls} />
              </>
            )}
          </span>
          <span
            className={textCls}
          >
            {node.type === 'dir' ? node.name : displayBase(node.path)}
          </span>
          {node.type === 'entry' && node.unread && (
            <span
              className={'h-1.5 w-1.5 shrink-0 rounded-full ' + (isSel ? 'bg-white' : isActive ? 'bg-indigo-600' : 'bg-indigo-500')}
              title="未读"
            />
          )}
          {node.type === 'dir' && node.unread ? (
            <span className="ml-auto shrink-0 rounded-full bg-rose-500 px-1.5 py-px text-[10px] font-medium leading-4 text-white">
              {node.unread}
            </span>
          ) : null}
        </div>
        {node.type === 'dir' && expanded.has(node.path) && renderNodes(node.children, depth + 1)}
      </div>
      )
    })()
  ))
  }

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-1.5 border-b border-zinc-200 px-2 py-2 dark:border-zinc-800">
        <Button className="px-2 py-1 text-xs" onClick={() => setDialog({ kind: 'new-entry', dir: defaultDir() })}>
          ＋ 条目
        </Button>
        <Button className="px-2 py-1 text-xs" onClick={() => setDialog({ kind: 'new-folder', dir: defaultDir() })}>
          ＋ 目录
        </Button>
        <button
          className="kb-touch ml-auto rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          onClick={() => void tree.refetch()}
          title="刷新"
          aria-label="刷新目录树"
        >
          <IconRefresh width={17} height={17} />
        </button>
        <Link
          to="/deleted"
          className="kb-touch rounded-lg p-2 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-700 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:hover:text-zinc-200 flex items-center justify-center"
          title="最近删除"
          aria-label="最近删除"
        >
          <IconTrash width={17} height={17} />
        </Link>
      </div>
      <div
        className="kb-scroll min-h-0 flex-1 overflow-auto px-1.5 py-1"
        onClick={(e) => {
          // 点击树内空白 = 取消选中（回到根）；不影响正在打开的条目
          if (e.target === e.currentTarget) setSelected(null)
        }}
      >
        {tree.isPending && (
          <div className="p-4">
            <Spinner />
          </div>
        )}
        {tree.isError && (
          <div className="p-4 text-xs text-rose-600">目录加载失败：{(tree.error as Error)?.message ?? ''}</div>
        )}
        {tree.data && tree.data.root.length === 0 && (
          <EmptyState icon="🗂" title="还没有内容" hint="点击上方「＋ 条目」创建第一个条目" />
        )}
        {tree.data && renderNodes(tree.data.root, 0)}
      </div>

      <ContextMenu state={menu} onClose={() => setMenu(null)} />

      {dialog?.kind === 'new-entry' && (
        <PromptDialog
          title={dialog.dir ? `在 ${dialog.dir}/ 下新建条目` : '新建条目'}
          label="条目名"
          placeholder="我的笔记"
          validate={(v) => validateName(v) ?? (v.includes('/') ? '不能包含 /' : null)}
          onSubmit={(v) =>
            mut.mutate(async () => {
              const path = dialog.dir ? `${dialog.dir}/${ensureMd(v)}` : ensureMd(v)
              await entriesApi.put(path, '')
              onOpenEdit(path)
            })
          }
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'new-folder' && (
        <PromptDialog
          title={dialog.dir ? `在 ${dialog.dir}/ 下新建目录` : '新建目录'}
          label="目录名"
          validate={validateName}
          onSubmit={(v) => mut.mutate(() => foldersApi.create(dialog.dir ? `${dialog.dir}/${v}` : v))}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'rename' && (
        <PromptDialog
          title={`重命名：${displayBase(dialog.path)}`}
          label="新名称"
          initial={displayBase(dialog.path)}
          validate={(v) => validateName(v) ?? (v.includes('/') ? '不能包含 /' : null)}
          onSubmit={(v) => {
            performMove(dialog.path, joinParent(dialog.path, dialog.path.endsWith('.md') ? ensureMd(v) : v))
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'move' && (
        <MoveDialog
          currentPath={dialog.path}
          isDir={dialog.isDir}
          onClose={() => setDialog(null)}
          onConfirm={(dir) => {
            performMove(dialog.path, dir ? `${dir}/${basename(dialog.path)}` : basename(dialog.path))
          }}
        />
      )}
      {dialog?.kind === 'share' && <ShareDialog path={dialog.path} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'delete-entry' && (
        <ConfirmDialog
          title="删除条目"
          message={`确定删除「${dialog.path}」？可通过该条目的历史页恢复。`}
          danger
          confirmText="删除"
          onConfirm={() =>
            mut.mutate(() => entriesApi.remove(dialog.path), {
              onSuccess: () => dialog.path === activePath && onCloseEntry(),
            })
          }
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'delete-dir' && (
        <ConfirmDialog
          title="删除目录"
          message={`确定递归删除目录「${dialog.path}」及其全部内容？`}
          danger
          confirmText="递归删除"
          onConfirm={() =>
            mut.mutate(() => foldersApi.remove(dialog.path, true), {
              onSuccess: () =>
                activePath && (activePath === dialog.path || activePath.startsWith(`${dialog.path}/`)) && onCloseEntry(),
            })
          }
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  )
}

function joinParent(path: string, newName: string): string {
  const p = parentPath(path)
  return p ? `${p}/${newName}` : newName
}
