import { useState } from 'react'
import { Modal } from '../../shared/ui/Modal'
import { Button } from '../../shared/ui/bits'
import type { ConflictDetails } from '../../shared/api/types'

export function ConflictDialog({
  localContent,
  conflict,
  onOverwrite,
  onAdopt,
  onClose,
}: {
  localContent: string
  conflict: ConflictDetails
  onOverwrite: () => void
  onAdopt: () => void
  onClose: () => void
}) {
  const [copied, setCopied] = useState(false)

  const copyLocal = async () => {
    try {
      await navigator.clipboard.writeText(localContent)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      /* 剪贴板不可用时静默 */
    }
  }

  return (
    <Modal
      title="保存冲突：服务器上的版本更新"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={copyLocal}>
            {copied ? '已复制 ✓' : '复制我的到剪贴板'}
          </Button>
          <Button variant="outline" onClick={onAdopt}>
            放弃本地，采用服务器
          </Button>
          <Button variant="danger" onClick={onOverwrite}>
            以我的覆盖
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <div className="mb-1 text-xs font-semibold text-indigo-600">我的本地内容（未保存）</div>
          <pre className="kb-scroll max-h-64 overflow-auto rounded-lg bg-zinc-50 p-3 text-xs whitespace-pre-wrap dark:bg-zinc-800">
            {localContent}
          </pre>
        </div>
        <div>
          <div className="mb-1 text-xs font-semibold text-emerald-600">服务器当前版本</div>
          <pre className="kb-scroll max-h-64 overflow-auto rounded-lg bg-zinc-50 p-3 text-xs whitespace-pre-wrap dark:bg-zinc-800">
            {conflict.content ?? '（服务器端已删除）'}
          </pre>
        </div>
      </div>
    </Modal>
  )
}
