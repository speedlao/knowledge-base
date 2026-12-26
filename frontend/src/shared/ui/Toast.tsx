import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'

export type ToastKind = 'info' | 'error' | 'success'
interface Toast {
  id: number
  kind: ToastKind
  text: string
}

interface ToastCtx {
  push: (text: string, kind?: ToastKind) => void
}

const Ctx = createContext<ToastCtx>({ push: () => {} })
let nextId = 1

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])

  const push = useCallback((text: string, kind: ToastKind = 'info') => {
    const id = nextId++
    setToasts((t) => [...t, { id, kind, text }])
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000)
  }, [])

  const value = useMemo(() => ({ push }), [push])

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-4 z-[100] flex flex-col gap-2" role="status">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={
              'pointer-events-auto max-w-[90vw] rounded-lg px-4 py-2.5 text-sm shadow-lg ring-1 ' +
              (t.kind === 'error'
                ? 'bg-rose-600 text-white ring-rose-700'
                : t.kind === 'success'
                  ? 'bg-emerald-600 text-white ring-emerald-700'
                  : 'bg-zinc-800 text-white ring-zinc-700')
            }
          >
            {t.text}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  )
}

export function useToast() {
  return useContext(Ctx)
}
