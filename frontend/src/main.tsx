import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './index.css'
import { AppProviders } from './app/providers'
import { AppRouter } from './app/router'
import { kbBase } from './shared/api/client'

// 子路径（web_root）部署时跳过 SW：precache 清单是构建期根绝对路径，子路径下会全部失配
if (!kbBase()) {
  registerSW({ immediate: true })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppProviders>
      <AppRouter />
    </AppProviders>
  </StrictMode>,
)
