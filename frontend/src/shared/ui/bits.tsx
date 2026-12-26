import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode } from 'react'

type Variant = 'primary' | 'ghost' | 'danger' | 'outline'

export function Button({
  variant = 'outline',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  const styles: Record<Variant, string> = {
    primary: 'bg-indigo-600 text-white hover:bg-indigo-500 disabled:bg-indigo-300 dark:disabled:bg-indigo-900',
    danger: 'bg-rose-600 text-white hover:bg-rose-500 disabled:bg-rose-300',
    ghost: 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800',
    outline:
      'border border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-zinc-600 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800',
  }
  return (
    <button
      className={
        'kb-touch rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60 ' +
        styles[variant] +
        ' ' +
        className
      }
      {...props}
    />
  )
}

export function Input({ className = '', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={
        'w-full rounded-lg border border-zinc-300 bg-white px-3 py-2 text-sm outline-none focus:border-indigo-500 dark:border-zinc-600 dark:bg-zinc-800 ' +
        className
      }
      {...props}
    />
  )
}

export function Spinner({ className = '' }: { className?: string }) {
  return (
    <span
      className={
        'inline-block h-4 w-4 animate-spin rounded-full border-2 border-zinc-300 border-t-indigo-600 align-middle ' +
        className
      }
      role="progressbar"
      aria-label="加载中"
    />
  )
}

export function Center({ children }: { children: ReactNode }) {
  return <div className="flex h-full items-center justify-center p-6 text-zinc-500">{children}</div>
}

export function EmptyState({ icon, title, hint }: { icon: string; title: string; hint?: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-zinc-400">
      <div className="text-5xl">{icon}</div>
      <div className="text-sm font-medium text-zinc-500 dark:text-zinc-400">{title}</div>
      {hint && <div className="text-xs">{hint}</div>}
    </div>
  )
}
