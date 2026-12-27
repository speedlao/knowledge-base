import { useState } from 'react'
import { authApi } from '../../shared/api/api'
import { Button, Input } from '../../shared/ui/bits'
import { Modal } from '../../shared/ui/Modal'
import { useToast } from '../../shared/ui/Toast'
import { ApiError } from '../../shared/api/client'

/** 自助改密：当前设备保持登录，其他设备会被踢出 */
export function ChangePasswordDialog({ onClose }: { onClose: () => void }) {
  const { push } = useToast()
  const [oldPw, setOldPw] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    if (pw.length < 8) {
      push('密码至少 8 位', 'error')
      return
    }
    if (pw !== pw2) {
      push('两次输入的新密码不一致', 'error')
      return
    }
    setBusy(true)
    try {
      await authApi.changePassword(oldPw, pw)
      push('密码已修改，其他设备需重新登录', 'success')
      onClose()
    } catch (e) {
      push(e instanceof ApiError ? e.message : '修改失败', 'error')
    } finally {
      setBusy(false)
    }
  }

  const label = 'block text-xs text-zinc-500 mb-1'
  return (
    <Modal
      title="修改密码"
      onClose={onClose}
      footer={
        <>
          <Button className="px-3 py-1.5 text-sm" onClick={onClose} disabled={busy}>
            取消
          </Button>
          <Button
            className="px-3 py-1.5 text-sm"
            variant="primary"
            onClick={() => void submit()}
            disabled={busy || !oldPw || !pw || !pw2}
          >
            {busy ? '提交中…' : '确认修改'}
          </Button>
        </>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div>
          <label className={label}>当前密码</label>
          <Input type="password" value={oldPw} onChange={(e) => setOldPw(e.target.value)} autoFocus />
        </div>
        <div>
          <label className={label}>新密码（至少 8 位）</label>
          <Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} />
        </div>
        <div>
          <label className={label}>确认新密码</label>
          <Input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
        </div>
        {/* 隐藏提交按钮让回车生效 */}
        <button type="submit" className="hidden" aria-hidden />
      </form>
      <p className="mt-3 text-xs text-zinc-400">修改成功后，其他设备上的登录会全部失效，需要重新登录。</p>
    </Modal>
  )
}
