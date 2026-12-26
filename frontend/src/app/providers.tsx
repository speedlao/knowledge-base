import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { setUnauthorizedHandler } from '../shared/api/client'
import { ToastProvider } from '../shared/ui/Toast'
import { ThemeProvider } from './theme'

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, err) => {
        // 认证类错误不重试
        const status = (err as { status?: number })?.status
        if (status === 401 || status === 403) return false
        return count < 2
      },
      staleTime: 10_000,
      refetchOnWindowFocus: false,
    },
  },
})

let handlerInstalled = false

export function AppProviders({ children }: { children: ReactNode }) {
  if (!handlerInstalled) {
    handlerInstalled = true
    setUnauthorizedHandler(() => {
      queryClient.clear()
      window.dispatchEvent(new CustomEvent('kb:unauthorized'))
    })
  }
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ToastProvider>{children}</ToastProvider>
      </ThemeProvider>
    </QueryClientProvider>
  )
}
