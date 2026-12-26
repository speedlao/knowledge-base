import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiRequest, ApiError, setUnauthorizedHandler } from './client'

function mockResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  } as Response
}

describe('api client', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    setUnauthorizedHandler(null)
  })
  afterEach(() => vi.restoreAllMocks())

  it('解析统一错误体为 ApiError', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => mockResponse(422, { error: { code: 'invalid_path', message: '非法路径：x' } })))
    const p = apiRequest('GET', '/entries/a.md')
    await expect(p).rejects.toBeInstanceOf(ApiError)
    try {
      await p
    } catch (e) {
      const err = e as ApiError
      expect(err.status).toBe(422)
      expect(err.code).toBe('invalid_path')
      expect(err.message).toBe('非法路径：x')
    }
  })

  it('非 GET 请求带 X-KB-Client，GET 不带；一律 include credentials', async () => {
    const fetchMock = vi.fn(async () => mockResponse(200, { ok: 1 }))
    vi.stubGlobal('fetch', fetchMock)
    await apiRequest('GET', '/me')
    await apiRequest('POST', '/folders', { body: { path: 'x' } })
    const [getUrl, getOpts] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    const [, postOpts] = fetchMock.mock.calls[1] as unknown as [string, RequestInit]
    expect(getUrl).toBe('/api/me')
    expect((getOpts.headers as Record<string, string>)['X-KB-Client']).toBeUndefined()
    expect(postOpts.method).toBe('POST')
    expect((postOpts.headers as Record<string, string>)['X-KB-Client']).toBe('web')
    expect(getOpts.credentials).toBe('include')
    expect(postOpts.credentials).toBe('include')
  })

  it('401 触发全局 unauthorized 回调', async () => {
    const handler = vi.fn()
    setUnauthorizedHandler(handler)
    vi.stubGlobal('fetch', vi.fn(async () => mockResponse(401, { error: { code: 'unauthorized', message: '未登录' } })))
    await expect(apiRequest('GET', '/me')).rejects.toBeInstanceOf(ApiError)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('409 解析 conflictDetails（content+etag）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        mockResponse(409, { error: { code: 'conflict', message: '冲突', details: { content: 'server', etag: 'abc' } } }),
      ),
    )
    try {
      await apiRequest('PUT', '/entries/a.md', { body: { content: 'x' } })
      expect.unreachable()
    } catch (e) {
      const err = e as ApiError
      expect(err.conflictDetails).toEqual({ content: 'server', etag: 'abc' })
    }
  })

  it('非 JSON 响应回退状态码默认文案', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 502, text: async () => '<html>bad gateway</html>' }) as unknown as Response))
    try {
      await apiRequest('GET', '/me')
      expect.unreachable()
    } catch (e) {
      const err = e as ApiError
      expect(err.code).toBe('bad_gateway')
    }
  })

  it('204 返回 undefined', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 204, text: async () => '' }) as unknown as Response))
    await expect(apiRequest('POST', '/auth/logout')).resolves.toBeUndefined()
  })
})
