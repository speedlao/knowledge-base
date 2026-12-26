import { useState, type ReactElement } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { searchApi } from '../../shared/api/api'
import { EmptyState, Spinner } from '../../shared/ui/bits'

/** /search?q= —— 结果列表 + 命中词高亮 */
export function SearchPage() {
  const [searchParams] = useSearchParams()
  const q = searchParams.get('q') ?? ''
  const [input, setInput] = useState(q)
  const navigate = useNavigate()

  const result = useQuery({
    queryKey: ['search', q],
    queryFn: () => searchApi.search(q, 50),
    enabled: q.trim().length > 0,
  })

  const submit = () => {
    const v = input.trim()
    if (!v) return
    navigate(`/search?q=${encodeURIComponent(v)}`)
  }

  return (
    <div className="mx-auto h-full max-w-3xl overflow-auto p-4 sm:p-6">
      <form
        className="mb-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <input
          className="w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-zinc-600"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="搜索文件名与内容…"
          autoFocus
        />
        <button className="rounded-lg bg-indigo-600 px-4 text-sm text-white hover:bg-indigo-500" type="submit">
          搜索
        </button>
      </form>

      {!q && <EmptyState icon="🔍" title="输入关键词开始搜索" />}
      {q && result.isPending && <Spinner className="mx-auto mt-8 h-6 w-6" />}
      {q && result.isError && <div className="text-sm text-rose-600">搜索失败</div>}
      {q && result.data && result.data.matches.length === 0 && (
        <EmptyState icon="🤷" title={`没有匹配「${q}」的内容`} />
      )}
      {result.data && result.data.matches.length > 0 && (
        <ul className="space-y-2">
          {result.data.matches.map((m) => (
            <li key={m.path}>
              <button
                className="block w-full rounded-lg border border-zinc-200 px-4 py-3 text-left hover:border-indigo-400 hover:bg-indigo-50/40 dark:border-zinc-700 dark:hover:bg-indigo-950/30"
                onClick={() =>
                  navigate(
                    `/?path=${encodeURIComponent(m.path)}&mode=view${m.line != null ? `&line=${m.line}` : ''}`,
                  )
                }
              >
                <div className="flex items-center gap-2 text-sm font-medium">
                  📄 <span className="truncate">{m.path}</span>
                  {m.line != null && <span className="text-xs text-zinc-400">L{m.line}</span>}
                </div>
                <div className="mt-1 truncate text-xs text-zinc-500">{renderHighlighted(m.preview, q)}</div>
              </button>
            </li>
          ))}
        </ul>
      )}
      {result.data?.truncated && <div className="mt-3 text-center text-xs text-zinc-400">结果过多，已截断</div>}
    </div>
  )
}

export function renderHighlighted(text: string, q: string) {
  if (!text || !q) return text
  const parts: (string | ReactElement)[] = []
  const lower = text.toLowerCase()
  const ql = q.toLowerCase()
  let pos = 0
  let k = 0
  for (;;) {
    const i = lower.indexOf(ql, pos)
    if (i < 0) break
    if (i > pos) parts.push(text.slice(pos, i))
    parts.push(
      <mark key={k++} className="rounded-sm bg-yellow-200 px-0.5 dark:bg-yellow-700">
        {text.slice(i, i + q.length)}
      </mark>,
    )
    pos = i + q.length
  }
  if (pos === 0) return text
  parts.push(text.slice(pos))
  return <>{parts}</>
}
