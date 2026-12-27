import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { kbBase } from '../shared/api/client'
import { LoginPage } from '../features/auth/LoginPage'
import { MainShell } from './MainShell'
import { EntryArea } from '../features/entry/EntryPane'
import { HistoryPage } from '../features/history/HistoryPage'
import { SearchPage } from '../features/search/SearchPage'
import { DeletedPage } from '../features/tree/DeletedPage'
import { AdminPage } from '../features/admin/UsersPage'

export function AppRouter() {
  return (
    <BrowserRouter basename={kbBase() || '/'}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route element={<MainShell />}>
          <Route index element={<EntryArea />} />
          <Route path="h/:encPath" element={<HistoryPage />} />
          <Route path="search" element={<SearchPage />} />
          <Route path="deleted" element={<DeletedPage />} />
          <Route path="admin/users" element={<AdminPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
