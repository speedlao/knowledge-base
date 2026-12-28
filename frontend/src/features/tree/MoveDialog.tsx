import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { treeApi } from '../../shared/api/api'
import type { TreeStat } from '../../shared/api/types'
import { Modal } from '../../shared/ui/Modal'
import { Button, EmptyState, Spinner } from '../../shared/ui/bits'
import { caselessCompare, parentPath, isInboxPath } from '../../shared/lib/paths'

interface DirRow {
  path: string // '' = 根目录
  name: string
  depth: number
}

function flattenDirs(nodes: TreeStat[], depth: number, out: DirRow[]) {
  const sorted = [...nodes].sort((a, b) => {
    if (a.type !== b.type) return a.type === 'dir' ? -1 : 1
    return caselessCompare(a.name, b.name)
  })
  for (const n of sorted) {
    if (n.type === 'dir') {
      out.push({ path: n.path, name: n.name, depth })
      flattenDirs(n.children, depth + 1, out)
    }
  }
}

/** 可视化选择移动目标目录（含根目录；排除自身与自身后代） */
export function MoveDialog({
  currentPath,
  isDir,
  onClose,
  onConfirm,
}: {
  currentPath: string
  isDir: boolean
  onClose: () => void
  onConfirm: (dir: string) => void
}) {
  const tree = useQuery({ queryKey: ['tree'], queryFn: treeApi.get })
  const [sel, setSel] = useState<string | null>(null)
  const currentParent = parentPath(currentPath)

  const rows = useMemo(() => {
    const out: DirRow[] = [{ path: '', name: '根目录', depth: 0 }]
    if (tree.data) flattenDirs(tree.data.root, 0, out)
    return out.filter(
      (r) =>
        r.path !== currentPath &&
        !(isDir && r.path.startsWith(`${currentPath}/`)) &&
        // 收件箱只收不发：不能作为移动目标（design-v1.1 §4）
        !isInboxPath(r.path),
    )
  }, [tree.data, currentPath, isDir])

  return (
    <Modal
      title={`移动到：${currentPath}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          <Button
            variant="primary"
            disabled={sel === null}
            onClick={() => sel !== null && onConfirm(sel)}
          >
            移动到此处
          </Button>
        </>
      }
    >
      {tree.isPending && (
        <div className="p-6 text-center">
          <Spinner className="mx-auto h-5 w-5" />
        </div>
      )}
      {tree.isError && <div className="p-4 text-sm text-rose-600">目录加载失败</div>}
      {tree.data && rows.length === 0 && <EmptyState icon="📂" title="没有可用的目标目录" />}
      {tree.data && (
        <div className="kb-scroll max-h-80 overflow-auto">
          <div className="mb-1.5 text-xs text-zinc-400">选择目标目录：</div>
          {rows.map((r) => {
            const here = r.path === currentParent
            const selected = sel === r.path
            return (
              <button
                key={r.path || '(root)'}
                disabled={here}
                onClick={() => setSel(r.path)}
                onDoubleClick={() => !here && onConfirm(r.path)}
                className={
                  'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm ' +
                  (selected
                    ? 'bg-indigo-600 text-white'
                    : here
                      ? 'cursor-not-allowed text-zinc-400 dark:text-zinc-600'
                      : 'hover:bg-zinc-100 dark:hover:bg-zinc-800')
                }
                style={{ paddingLeft: 10 + r.depth * 16 }}
              >
                <span className="shrink-0 text-xs">{r.path === '' ? '🏠' : '📁'}</span>
                <span className="truncate">{r.name}</span>
                {here && <span className="ml-auto shrink-0 text-[11px] opacity-60">（当前位置）</span>}
                {selected && !here && <span className="ml-auto shrink-0">✓</span>}
              </button>
            )
          })}
        </div>
      )}
    </Modal>
  )
}
