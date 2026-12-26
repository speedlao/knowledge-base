import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'

export type ThemeMode = 'light' | 'dark' | 'system'
const KEY = 'kb:theme'

interface ThemeCtx {
  mode: ThemeMode
  isDark: boolean
  cycle: () => void
}

const Ctx = createContext<ThemeCtx>({ mode: 'system', isDark: false, cycle: () => {} })

function apply(mode: ThemeMode): boolean {
  const dark = mode === 'dark' || (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.classList.toggle('dark', dark)
  return dark
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>(() => {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' || v === 'system' ? v : 'system'
  })
  const [isDark, setIsDark] = useState(() => apply(mode))

  useEffect(() => {
    setIsDark(apply(mode))
    if (mode !== 'system') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const listener = () => setIsDark(apply('system'))
    mq.addEventListener('change', listener)
    return () => mq.removeEventListener('change', listener)
  }, [mode])

  const cycle = useCallback(() => {
    setMode((m) => {
      const next: ThemeMode = m === 'light' ? 'dark' : m === 'dark' ? 'system' : 'light'
      localStorage.setItem(KEY, next)
      return next
    })
  }, [])

  return <Ctx.Provider value={{ mode, isDark, cycle }}>{children}</Ctx.Provider>
}

export function useTheme() {
  return useContext(Ctx)
}
