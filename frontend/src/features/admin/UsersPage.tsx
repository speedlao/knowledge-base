import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { adminApi, backupApi, type BackupPreview } from '../../shared/api/api'
import { useAuth } from '../auth/useAuth'
import { Button, Center, EmptyState, Input, Spinner } from '../../shared/ui/bits'
import { ConfirmDialog, PromptDialog } from '../../shared/ui/Modal'
import { useToast } from '../../shared/ui/Toast'
import { ApiError } from '../../shared/api/client'

type ImportState =
  | { phase: 'uploading'; name: string }
  | { phase: 'confirm'; token: string; name: string; preview: BackupPreview }
  | { phase: 'applying' }
  | null

/** /admin/users —— 仅 admin：列表 / 创建 / 重置密码 / 启停 / 管理员切换 */
export function AdminPage() {
  const { user } = useAuth()
  const qc = useQueryClient()
  const { push } = useToast()
  const navigate = useNavigate()
  const fileRef = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState<ImportState>(null)
  const [exporting, setExporting] = useState(false)
  const [running, setRunning] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [creating, setCreating] = useState(false)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [makeAdmin, setMakeAdmin] = useState(false)
  const [busy, setBusy] = useState(false)
  const [dialog, setDialog] = useState<
    | null
    | { kind: 'reset'; target: string }
    | { kind: 'toggle'; target: string; active: boolean }
    | { kind: 'admin'; target: string; admin: boolean }
    | { kind: 'del-backup'; target: string }
  >(null)

  const list = useQuery({ queryKey: ['admin-users'], queryFn: adminApi.list, enabled: !!user?.is_admin })
  const files = useQuery({ queryKey: ['admin-backups'], queryFn: backupApi.files, enabled: !!user?.is_admin })

  if (!user?.is_admin) return <EmptyState icon="🔒" title="需要管理员权限" />
  if (list.isPending) return <Center><Spinner className="h-6 w-6" /></Center>
  if (list.isError) return <Center>加载失败</Center>

  const err = (e: unknown) => push(e instanceof ApiError ? e.message : '操作失败', 'error')
  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-users'] })
  const refreshFiles = () => qc.invalidateQueries({ queryKey: ['admin-backups'] })

  const KIND_LABEL: Record<string, string> = { auto: '定时', safety: '恢复前', manual: '手动' }
  const fmtSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(0)} KB` : `${n} B`)

  const doRunNow = async () => {
    setRunning(true)
    try {
      await backupApi.runNow()
      push('已备份到服务器', 'success')
      refreshFiles()
    } catch (e) {
      err(e)
    } finally {
      setRunning(false)
    }
  }

  const doRestoreFromServer = async (name: string) => {
    setRestoring(true)
    try {
      const r = await backupApi.importServer(name)
      setImporting({ phase: 'confirm', token: r.token, name, preview: r.preview })
    } catch (e) {
      err(e)
    } finally {
      setRestoring(false)
    }
  }

  const doExport = async () => {
    setExporting(true)
    try {
      await backupApi.export()
      push('备份已导出', 'success')
    } catch (e) {
      err(e)
    } finally {
      setExporting(false)
    }
  }

  const doImportPick = () => {
    fileRef.current?.click()
  }

  const onFilePicked = async (file: File | undefined) => {
    if (!file) return
    setImporting({ phase: 'uploading', name: file.name })
    try {
      const r = await backupApi.importUpload(file)
      setImporting({ phase: 'confirm', token: r.token, name: file.name, preview: r.preview })
    } catch (e) {
      err(e)
      setImporting(null)
    }
  }

  const doImportConfirm = async (token: string) => {
    setImporting({ phase: 'applying' })
    try {
      await backupApi.importConfirm(token)
      setImporting(null)
      push('恢复完成，请重新登录', 'success')
      qc.clear()
      navigate('/login', { replace: true })
    } catch (e) {
      err(e)
      setImporting(null)
    }
  }

  const doImportCancel = (token: string) => {
    void backupApi.importCancel(token).catch(() => undefined)
    setImporting(null)
  }

  const create = async () => {
    setBusy(true)
    try {
      await adminApi.create(username.trim(), password, makeAdmin)
      push(`已创建用户 ${username.trim()}`, 'success')
      setUsername('')
      setPassword('')
      setMakeAdmin(false)
      setCreating(false)
      refresh()
    } catch (e) {
      err(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto h-full max-w-4xl overflow-auto p-4 sm:p-6">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-lg font-bold">系统管理</h1>
        <Button variant="primary" onClick={() => setCreating((v) => !v)}>
          ＋ 创建用户
        </Button>
      </div>

      {creating && (
        <form
          className="mb-5 flex flex-wrap items-end gap-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-700"
          onSubmit={(e) => {
            e.preventDefault()
            void create()
          }}
        >
          <label className="text-xs">
            用户名
            <Input className="mt-1" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="小写字母/数字/-/_，2–32" />
          </label>
          <label className="text-xs">
            密码
            <Input className="mt-1" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="至少 8 位" />
          </label>
          <label className="flex items-center gap-1.5 pb-2 text-xs">
            <input type="checkbox" checked={makeAdmin} onChange={(e) => setMakeAdmin(e.target.checked)} className="accent-indigo-600" />
            管理员
          </label>
          <Button type="submit" variant="primary" className="mb-0.5" disabled={busy || !username || !password}>
            {busy ? '创建中…' : '创建'}
          </Button>
        </form>
      )}

      <div className="overflow-hidden rounded-xl ring-1 ring-zinc-200 dark:ring-zinc-700">
        <table className="w-full text-sm">
          <thead className="bg-zinc-50 text-left text-xs text-zinc-500 dark:bg-zinc-900">
            <tr>
              <th className="px-4 py-2.5">用户名</th>
              <th className="px-4 py-2.5">角色</th>
              <th className="px-4 py-2.5">状态</th>
              <th className="px-4 py-2.5">创建时间</th>
              <th className="px-4 py-2.5 text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            {list.data.users.map((u) => (
              <tr key={u.username} className="border-t border-zinc-100 dark:border-zinc-800">
                <td className="px-4 py-2.5 font-medium">{u.username}</td>
                <td className="px-4 py-2.5">{u.is_admin ? <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-xs text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">管理员</span> : '普通'}</td>
                <td className="px-4 py-2.5">
                  {u.is_active ? <span className="text-emerald-600">启用</span> : <span className="text-rose-600">已禁用</span>}
                </td>
                <td className="px-4 py-2.5 text-xs text-zinc-400">{u.created_at ? new Date(u.created_at).toLocaleString() : '—'}</td>
                <td className="px-4 py-2.5 text-right">
                  <div className="flex justify-end gap-1">
                    <Button className="px-2 py-1 text-xs" onClick={() => setDialog({ kind: 'reset', target: u.username })}>
                      重置密码
                    </Button>
                    <Button
                      className="px-2 py-1 text-xs"
                      onClick={() => setDialog({ kind: 'toggle', target: u.username, active: u.is_active })}
                    >
                      {u.is_active ? '禁用' : '启用'}
                    </Button>
                    <Button className="px-2 py-1 text-xs" onClick={() => setDialog({ kind: 'admin', target: u.username, admin: u.is_admin })}>
                      {u.is_admin ? '取消管理员' : '设为管理员'}
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* 备份与恢复 */}
      <section className="mt-8 rounded-xl border border-zinc-200 p-4 dark:border-zinc-700">
        <h2 className="text-sm font-semibold">备份与恢复</h2>
        <p className="mt-1 text-xs text-zinc-500">
          导出为单个 .kbbackup.tgz（全部内容 + 完整历史 + 用户数据）。导入将
          <span className="font-medium text-rose-600"> 全量覆盖 </span>
          当前所有数据，不可撤销；导入前系统会自动留存一份安全备份。
        </p>
        <div className="mt-3 flex gap-2">
          <Button className="px-3 py-1.5 text-xs" onClick={() => void doExport()} disabled={exporting || running || !!importing}>
            {exporting ? '导出中…' : '⬇ 导出下载'}
          </Button>
          <Button className="px-3 py-1.5 text-xs" onClick={() => void doRunNow()} disabled={exporting || running || !!importing}>
            {running ? '备份中…' : '＋ 立即备份'}
          </Button>
          <Button
            className="px-3 py-1.5 text-xs"
            onClick={doImportPick}
            disabled={exporting || running || !!importing}
          >
            {importing?.phase === 'uploading' ? `上传校验中（${importing.name}）…` : '⬆ 从本地导入'}
          </Button>
          {(importing?.phase === 'applying' || restoring) && (
            <span className="flex items-center gap-1.5 text-xs text-zinc-500">
              <Spinner className="h-3.5 w-3.5" /> {restoring && !importing ? '校验中…' : '恢复中，写操作已暂停…'}
            </span>
          )}
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".tgz,.gz,application/gzip"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            void onFilePicked(file)
          }}
        />

        {files.data && files.data.files.length > 0 && (
          <div className="mt-4 overflow-hidden rounded-lg ring-1 ring-zinc-200 dark:ring-zinc-700">
            <table className="w-full text-xs">
              <thead className="bg-zinc-50 text-left text-zinc-500 dark:bg-zinc-900">
                <tr>
                  <th className="whitespace-nowrap px-3 py-2">备份文件</th>
                  <th className="whitespace-nowrap px-3 py-2">类型</th>
                  <th className="whitespace-nowrap px-3 py-2">导出时间</th>
                  <th className="whitespace-nowrap px-3 py-2">大小</th>
                  <th className="whitespace-nowrap px-3 py-2">内容</th>
                  <th className="w-0 whitespace-nowrap px-3 py-2 text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {files.data.files.map((f) => (
                  <tr key={f.name} className="border-t border-zinc-100 dark:border-zinc-800">
                    <td className="max-w-[220px] truncate px-3 py-2 font-mono" title={f.name}>
                      {f.name.replace(/\.kbbackup\.tgz$/, '')}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <span
                        className={
                          'inline-block whitespace-nowrap rounded px-1.5 py-0.5 ' +
                          (f.kind === 'safety'
                            ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                            : f.kind === 'auto'
                              ? 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'
                              : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300')
                        }
                      >
                        {KIND_LABEL[f.kind] ?? f.kind}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-zinc-500">
                      {f.exported_at
                        ? `${new Date(f.exported_at).toLocaleDateString()} ${new Date(f.exported_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                        : '—'}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-zinc-500">{fmtSize(f.size)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-zinc-500">
                      {f.counts ? `${f.counts.users} 用户 · ${f.counts.entries} 条目` : '—'}
                    </td>
                    <td className="w-0 whitespace-nowrap px-3 py-2">
                      <div className="flex justify-end gap-1">
                        <Button
                          className="whitespace-nowrap px-2 py-1 text-xs"
                          disabled={!!importing || restoring}
                          onClick={() => void doRestoreFromServer(f.name)}
                        >
                          恢复
                        </Button>
                        <Button className="whitespace-nowrap px-2 py-1 text-xs" onClick={() => void backupApi.download(f.name).catch(err)}>
                          下载
                        </Button>
                        <Button className="whitespace-nowrap px-2 py-1 text-xs" onClick={() => setDialog({ kind: 'del-backup', target: f.name })}>
                          删除
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {importing?.phase === 'confirm' && (
        <ConfirmDialog
          title="确认全量恢复"
          danger
          message={
            <div className="space-y-1.5">
              <div>备份文件:{importing.name}</div>
              <div>导出时间:{importing.preview.exported_at ? new Date(importing.preview.exported_at).toLocaleString() : '未知'}</div>
              <div>
                包含:{importing.preview.counts.users} 个用户 · {importing.preview.counts.entries} 个条目
                <span className="ml-1 text-xs text-zinc-400">（repo {importing.preview.repo_head.slice(0, 7)}）</span>
              </div>
              <div className="mt-2 rounded-lg bg-rose-50 p-2 text-rose-600 dark:bg-rose-950/40 dark:text-rose-300">
                将覆盖当前全部内容、用户与会话，且不可撤销。完成后所有用户（包括你）需重新登录。
              </div>
            </div>
          }
          onConfirm={() => void doImportConfirm(importing.token)}
          onClose={() => doImportCancel(importing.token)}
        />
      )}
      {dialog?.kind === 'reset' && (
        <PromptDialog
          title={`重置密码：${dialog.target}`}
          label="新密码（至少 8 位）"
          validate={(v) => (v.length < 8 ? '至少 8 位' : null)}
          onSubmit={async (v) => {
            try {
              await adminApi.patch(dialog.target, { password: v })
              push('密码已重置', 'success')
            } catch (e) {
              err(e)
            }
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'toggle' && (
        <ConfirmDialog
          title={dialog.active ? '禁用用户' : '启用用户'}
          message={`确定${dialog.active ? '禁用' : '启用'}「${dialog.target}」？${dialog.active ? '该用户将无法登录。' : ''}`}
          danger={dialog.active}
          onConfirm={async () => {
            try {
              await adminApi.patch(dialog.target, { is_active: !dialog.active })
              refresh()
            } catch (e) {
              err(e)
            }
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'admin' && (
        <ConfirmDialog
          title={dialog.admin ? '取消管理员' : '设为管理员'}
          message={`确定将「${dialog.target}」${dialog.admin ? '取消' : '设为'}管理员？`}
          onConfirm={async () => {
            try {
              await adminApi.patch(dialog.target, { is_admin: !dialog.admin })
              refresh()
            } catch (e) {
              err(e)
            }
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'del-backup' && (
        <ConfirmDialog
          title="删除备份"
          message={<>确定删除备份「{dialog.target}」？此操作不可恢复。</>}
          danger
          onConfirm={async () => {
            try {
              await backupApi.remove(dialog.target)
              push('已删除', 'success')
              refreshFiles()
            } catch (e) {
              err(e)
            }
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  )
}
