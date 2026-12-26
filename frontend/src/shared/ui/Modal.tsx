import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Button } from './bits'

export function Modal({
  title,
  children,
  onClose,
  footer,
}: {
  title: string
  children: ReactNode
  onClose: () => void
  footer?: ReactNode
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/40 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="max-h-[85vh] w-full max-w-lg overflow-auto rounded-xl bg-white shadow-2xl ring-1 ring-zinc-200 dark:bg-zinc-900 dark:ring-zinc-700">
        <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-700">
          <h2 className="text-sm font-semibold">{title}</h2>
          <button onClick={onClose} className="rounded p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800" aria-label="关闭">
            ✕
          </button>
        </div>
        <div className="px-4 py-3">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-zinc-200 px-4 py-3 dark:border-zinc-700">{footer}</div>}
      </div>
    </div>
  )
}

export function ConfirmDialog({
  title,
  message,
  danger,
  confirmText,
  onConfirm,
  onClose,
}: {
  title: string
  message: ReactNode
  danger?: boolean
  confirmText?: string
  onConfirm: () => void
  onClose: () => void
}) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>取消</Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            onClick={() => {
              onConfirm()
              onClose()
            }}
          >
            {confirmText ?? '确定'}
          </Button>
        </>
      }
    >
      <div className="text-sm">{message}</div>
    </Modal>
  )
}

export function PromptDialog({
  title,
  label,
  initial,
  placeholder,
  validate,
  onSubmit,
  onClose,
}: {
  title: string
  label: string
  initial?: string
  placeholder?: string
  validate?: (v: string) => string | null
  onSubmit: (v: string) => void
  onClose: () => void
}) {
  const [value, setValue] = useState(initial ?? '')
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => ref.current?.focus(), [])

  const submit = () => {
    const v = value.trim()
    if (!v) return setError('不能为空')
    const err = validate?.(v)
    if (err) return setError(err)
    onSubmit(v)
    onClose()
  }

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>取消</Button>
          <Button variant="primary" onClick={submit}>确定</Button>
        </>
      }
    >
      <label className="block text-sm">
        <span className="mb-1 block text-zinc-600 dark:text-zinc-400">{label}</span>
        <input
          ref={ref}
          className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-zinc-600 dark:bg-zinc-800"
          value={value}
          placeholder={placeholder}
          onChange={(e) => {
            setValue(e.target.value)
            setError(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
          }}
        />
        {error && <span className="mt-1 block text-xs text-rose-600">{error}</span>}
      </label>
    </Modal>
  )
}
