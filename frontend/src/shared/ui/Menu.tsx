import { useEffect, useRef, type ReactNode } from 'react'

export interface MenuItem {
  label: string
  danger?: boolean
  disabled?: boolean
  onClick: () => void
}

export interface MenuState {
  x: number
  y: number
  items: MenuItem[]
}

export function ContextMenu({ state, onClose }: { state: MenuState | null; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!state) return
    const close = () => onClose()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    // 用 pointerdown 而非 click：触摸长按开菜单后手指松开的合成 click 不会误关，
    // 而下一次点菜单外任意处即关（与高亮取消同一手势完成，不再慢一拍）
    const onDown = (e: PointerEvent) => {
      if (ref.current && e.target instanceof Node && ref.current.contains(e.target)) return
      onClose()
    }
    // 下一帧再挂监听，避免打开它的点击/长按事件立即关闭
    const t = window.setTimeout(() => {
      window.addEventListener('pointerdown', onDown)
      window.addEventListener('contextmenu', close)
      window.addEventListener('scroll', close, true)
      window.addEventListener('resize', close)
    }, 0)
    window.addEventListener('keydown', onKey)
    return () => {
      window.clearTimeout(t)
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('contextmenu', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [state, onClose])

  if (!state) return null

  // 简单防出界
  const style = {
    left: Math.min(state.x, window.innerWidth - 180),
    top: Math.min(state.y, window.innerHeight - Math.max(40, state.items.length * 36 + 12)),
  } as const

  return (
    <div
      ref={ref}
      className="fixed z-[95] min-w-[160px] rounded-lg bg-white py-1 shadow-xl ring-1 ring-zinc-200 dark:bg-zinc-800 dark:ring-zinc-600"
      style={style}
      onClick={(e) => e.stopPropagation()}
    >
      {state.items.map((item, i) => (
        <button
          key={i}
          disabled={item.disabled}
          className={
            'block w-full px-3.5 py-2 text-left text-sm disabled:opacity-40 ' +
            (item.danger
              ? 'text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950'
              : 'hover:bg-zinc-100 dark:hover:bg-zinc-700')
          }
          onClick={() => {
            onClose()
            item.onClick()
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  )
}

export function Dropdown({ children, open, onClose }: { children: ReactNode; open: boolean; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open, onClose])
  if (!open) return null
  return (
    <div
      ref={ref}
      className="absolute right-0 top-full z-[80] mt-1 min-w-[160px] rounded-lg bg-white py-1 shadow-xl ring-1 ring-zinc-200 dark:bg-zinc-800 dark:ring-zinc-600"
    >
      {children}
    </div>
  )
}
