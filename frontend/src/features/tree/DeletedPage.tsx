import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { deletedApi } from '../../shared/api/api'
import { Button, EmptyState, Spinner } from '../../shared/ui/bits'
import { ConfirmDialog } from '../../shared/ui/Modal'
import { useToast } from '../../shared/ui/Toast'
import { ApiError } from '../../shared/api/client'

/** /deleted —— 当前用户的删除记录，一键恢复最近可读取版本 */
export function DeletedPage() {
  const qc = useQueryClient()
  const { push } = useToast()
  const [confirmPath, setConfirmPath] = useState<string | null>(null)

  const list = useQuery({ queryKey: ['deleted'], queryFn: () => deletedApi.list() })
  const items = list.data?.items ?? []

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <h1 className="text-sm font-semibold">最近删除</h1>
        <p className="mt-0.5 text-xs text-zinc-400">
          删除的条目保留在 git 历史中，可一键恢复最近版本，或进入版本历史挑选任意版本。
        </p>
      </div>
      <div className="kb-scroll min-h-0 flex-1 overflow-auto">
        {list.isPending ? (
          <div className="flex justify-center py-10">
            <Spinner className="h-6 w-6" />
          </div>
        ) : items.length === 0 ? (
          <EmptyState icon="🗑️" title="没有已删除的条目" hint="删除条目后可在这里找回" />
        ) : (
          <ul>
            {items.map((i) => (
              <li
                key={i.path}
                className="flex items-center gap-3 border-b border-zinc-100 px-4 py-2.5 dark:border-zinc-800/60"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-mono text-[13px]">{i.path}</div>
                  <div className="mt-0.5 text-xs text-zinc-400">
                    {i.deleted_by} 删除于 {new Date(i.deleted_at).toLocaleString()}
                  </div>
                </div>
                <Link
                  to={`/h/${encodeURIComponent(i.path)}`}
                  className="shrink-0 whitespace-nowrap rounded-lg px-2 py-1 text-xs text-indigo-600 hover:bg-zinc-100 dark:text-indigo-400 dark:hover:bg-zinc-800"
                >
                  历史
                </Link>
                <Button className="shrink-0 px-2.5 py-1 text-xs" onClick={() => setConfirmPath(i.path)}>
                  恢复
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {confirmPath && (
        <ConfirmDialog
          title="恢复条目"
          message={`恢复「${confirmPath}」到删除前的最近版本？`}
          confirmText="恢复"
          onConfirm={async () => {
            try {
              await deletedApi.restore(confirmPath)
              push('已恢复', 'success')
              void list.refetch()
              qc.invalidateQueries({ queryKey: ['tree'] })
              qc.invalidateQueries({ queryKey: ['entry'] })
            } catch (e) {
              push(e instanceof ApiError ? e.message : '恢复失败', 'error')
            }
          }}
          onClose={() => setConfirmPath(null)}
        />
      )}
    </div>
  )
}
