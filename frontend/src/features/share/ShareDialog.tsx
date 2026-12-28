import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { sharesApi } from '../../shared/api/api'
import { ApiError } from '../../shared/api/client'
import { Modal } from '../../shared/ui/Modal'
import { Button } from '../../shared/ui/bits'
import { useToast } from '../../shared/ui/Toast'

/** 分享条目为文件副本到接收者「收件箱」（design-v1.1 §8）：历史账户自动补全 */
export function ShareDialog({ path, onClose }: { path: string; onClose: () => void }) {
  const [to, setTo] = useState('')
  const [busy, setBusy] = useState(false)
  const { push } = useToast()
  const contacts = useQuery({ queryKey: ['share-contacts'], queryFn: sharesApi.recipients })

  const submit = async () => {
    const name = to.trim()
    if (!name || busy) return
    setBusy(true)
    try {
      const r = await sharesApi.share(path, name)
      push(`已分享给 ${r.to}${r.deduped ? `（重名另存为 ${r.name}）` : ''}`, 'success')
      void contacts.refetch()
      onClose()
    } catch (e) {
      push(e instanceof ApiError ? e.message : '分享失败，请重试', 'error')
      setBusy(false)
    }
  }

  return (
    <Modal
      title={`分享：${path}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>取消</Button>
          <Button variant="primary" disabled={!to.trim() || busy} onClick={() => void submit()}>
            {busy ? '分享中…' : '分享'}
          </Button>
        </>
      }
    >
      <label className="block text-sm">
        接收用户
        <input
          list="kb-share-contacts"
          value={to}
          autoFocus
          onChange={(e) => setTo(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void submit()}
          placeholder="输入对方账户名"
          className="mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900"
        />
      </label>
      <datalist id="kb-share-contacts">
        {contacts.data?.recipients.map((c) => (
          <option key={c.username} value={c.username} label={`最近分享 · ${c.share_count} 次`} />
        ))}
      </datalist>
      <p className="mt-2 text-xs text-zinc-500">
        对方将在其「收件箱」收到该条目的独立副本，此后双方互不影响。
      </p>
    </Modal>
  )
}
