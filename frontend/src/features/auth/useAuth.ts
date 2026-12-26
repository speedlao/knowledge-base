import { useCallback, useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { authApi } from '../../shared/api/api'
import type { UserInfo } from '../../shared/api/types'
import { queryClient } from '../../app/providers'

/** 当前用户。loggedOut=true 时未登录；error 非空表示 me 请求失败。 */
export function useAuth() {
  const [loggedOut, setLoggedOut] = useState(() => sessionStorage.getItem('kb:loggedOut') === '1')

  const query = useQuery({
    queryKey: ['me'],
    queryFn: authApi.me,
    enabled: !loggedOut,
    retry: 0,
  })

  const navigate = useNavigate()

  const gotoLogin = useCallback(() => {
    sessionStorage.setItem('kb:loggedOut', '1')
    setLoggedOut(true)
    navigate('/login', { replace: true })
  }, [navigate])

  // 全局 401（client.ts 回调）→ 跳登录
  useEffect(() => {
    const onUnauth = () => gotoLogin()
    window.addEventListener('kb:unauthorized', onUnauth)
    return () => window.removeEventListener('kb:unauthorized', onUnauth)
  }, [gotoLogin])

  // me 401 → 跳登录；成功 → 清除标记
  useEffect(() => {
    if (query.data) {
      sessionStorage.removeItem('kb:loggedOut')
      if (loggedOut) setLoggedOut(false)
    } else if (query.error && (query.error as { status?: number }).status === 401 && !loggedOut) {
      gotoLogin()
    }
  }, [query.data, query.error, loggedOut, gotoLogin])

  const login = useCallback(
    async (username: string, password: string): Promise<UserInfo> => {
      const user = await authApi.login(username, password)
      sessionStorage.removeItem('kb:loggedOut')
      queryClient.setQueryData(['me'], user)
      setLoggedOut(false)
      return user
    },
    [],
  )

  const logout = useCallback(async () => {
    try {
      await authApi.logout()
    } finally {
      gotoLogin()
    }
  }, [gotoLogin])

  return {
    user: query.data ?? null,
    loading: !loggedOut && query.isPending,
    loggedOut,
    login,
    logout,
  }
}
