import { useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { historyApi } from '../../shared/api/api'
import { Center, Button, Spinner } from '../../shared/ui/bits'
import { ConfirmDialog } from '../../shared/ui/Modal'
import { useToast } from '../../shared/ui/Toast'
import { ApiError } from '../../shared/api/client'

/** /h/:encPath —— commit 列表 + 版本预览 + diff + 恢复 */
export function HistoryPage() {
  const { encPath } = useParams()
  // react-router 已对路由参数解码，勿二次解码（含 % 的文件名会抛 URIError）
  const path = encPath ?? ''
  const navigate = useNavigate()
  const { push } = useToast()
  const [selected, setSelected] = useState<string | null>(null)
  const [confirmSha, setConfirmSha] = useState<string | null>(null)

  const list = useQuery({
    queryKey: ['history', path],
    queryFn: () => historyApi.list(path, 100),
    enabled: !!path,
  })

  const commits = list.data?.commits ?? []
  const sha = selected ?? commits[0]?.sha ?? null
  const idx = commits.findIndex((c) => c.sha === sha)

  const detail = useQuery({
    queryKey: ['history-content', path, sha],
    queryFn: () => historyApi.content(path, sha!),
    enabled: !!sha,
  })

  // 与上一版（更早的 commit）的 diff；首版无 diff
  const parent = idx >= 0 && idx + 1 < commits.length ? commits[idx + 1] : null
  const diff = useQuery({
    queryKey: ['history-diff', path, sha, parent?.sha],
    queryFn: () => historyApi.diff(path, parent!.sha, sha!),
    enabled: !!sha && !!parent,
  })

  if (!path) return <Center>参数缺失</Center>
  if (list.isPending) return <Center><Spinner className="h-6 w-6" /></Center>
  if (list.isError)
    return <Center>历史加载失败：{(list.error as ApiError).message ?? ''}</Center>

  return (
    <div className="flex h-full min-h-0">
      {/* commit 列表 */}
      <aside className="kb-scroll w-72 shrink-0 overflow-auto border-r border-zinc-200 p-2 dark:border-zinc-800">
        <div className="mb-2 px-2 text-xs font-semibold text-zinc-400">{commits.length} 个版本</div>
        {commits.map((c) => (
          <button
            key={c.sha}
            className={
              'mb-1 block w-full rounded-lg px-2.5 py-2 text-left text-xs ' +
              (c.sha === sha
                ? 'bg-indigo-100 dark:bg-indigo-950'
                : 'hover:bg-zinc-100 dark:hover:bg-zinc-800')
            }
            onClick={() => setSelected(c.sha)}
          >
            <div className="truncate font-medium">{c.message}</div>
            <div className="mt-0.5 flex gap-2 text-zinc-400">
              <span>{c.author}</span>
              <span>{new Date(c.date).toLocaleString()}</span>
              <span className="font-mono">{c.sha.slice(0, 7)}</span>
            </div>
          </button>
        ))}
        {commits.length === 0 && <div className="p-3 text-xs text-zinc-400">无历史</div>}
      </aside>

      {/* 版本内容 + diff */}
      <div className="kb-scroll min-w-0 flex-1 overflow-auto p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Button onClick={() => navigate(`/?path=${encodeURIComponent(path)}`)}>← 返回 entry</Button>
          <Button
            variant="primary"
            onClick={() => setConfirmSha(sha)}
            disabled={!sha || detail.isPending}
          >
            恢复此版本
          </Button>
          {sha && <span className="font-mono text-xs text-zinc-400">{sha.slice(0, 40)}</span>}
        </div>

        {detail.isPending && <Spinner />}
        {detail.data && (
          <>
            <h3 className="mb-2 text-sm font-semibold">该版本内容</h3>
            <pre className="kb-scroll mb-6 max-h-[40vh] overflow-auto rounded-lg bg-zinc-50 p-4 text-[13px] whitespace-pre-wrap dark:bg-zinc-900">
              {detail.data.content}
            </pre>
            <h3 className="mb-2 text-sm font-semibold">{parent ? `与上一版（${parent.sha.slice(0, 7)}）的 diff` : '首次提交'}</h3>
            {diff.isPending && parent && <Spinner />}
            {diff.data && <DiffView text={diff.data.diff} />}
            {!parent && (
              <div className="rounded-lg bg-zinc-50 p-4 text-xs text-zinc-400 dark:bg-zinc-900">
                这是该 entry 的首个版本。
              </div>
            )}
          </>
        )}
      </div>

      {confirmSha && (
        <ConfirmDialog
          title="恢复版本"
          message={`将 entry 恢复到 ${confirmSha.slice(0, 7)}？当前内容会保留在该 entry 的历史中。`}
          confirmText="恢复"
          onConfirm={async () => {
            try {
              await historyApi.restore(path, confirmSha)
              push('已恢复', 'success')
              void list.refetch()
            } catch (e) {
              push(e instanceof ApiError ? e.message : '恢复失败', 'error')
            }
          }}
          onClose={() => setConfirmSha(null)}
        />
      )}
    </div>
  )
}

export function DiffView({ text }: { text: string }) {
  return (
    <pre className="kb-diff">
      {text.split('\n').map((line, i) => {
        const cls = line.startsWith('+') && !line.startsWith('+++')
          ? 'add'
          : line.startsWith('-') && !line.startsWith('---')
            ? 'del'
            : line.startsWith('@@')
              ? 'hunk'
              : line.startsWith('diff ') || line.startsWith('index ') || line.startsWith('---') || line.startsWith('+++')
                ? 'meta'
                : ''
        return (
          <div key={i} className={cls}>
            {line || ' '}
          </div>
        )
      })}
    </pre>
  )
}
