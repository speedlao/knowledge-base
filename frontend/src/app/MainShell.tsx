import { useEffect, useRef, useState } from 'react'
import { Link, Outlet, useNavigate, useSearchParams, useLocation } from 'react-router-dom'
import { useAuth } from '../features/auth/useAuth'
import { Spinner } from '../shared/ui/bits'
import { Dropdown } from '../shared/ui/Menu'
import { useTheme } from './theme'
import { TreePanel } from '../features/tree/TreePanel'
import { joinPath, splitPath } from '../shared/lib/paths'
import { EVT_ENTRY_CAPS, EVT_TOGGLE_MODE, emit, on, type EntryCaps } from '../shared/lib/bus'

const TREE_W_KEY = 'kb:treew'

export function MainShell() {
  const { user, loading, logout, loggedOut } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const { isDark, cycle } = useTheme()

  const activePath = location.pathname === '/' ? searchParams.get('path') : null
  const mode = searchParams.get('mode') === 'edit' ? 'edit' : 'view'

  const [treeCollapsed, setTreeCollapsed] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [userMenu, setUserMenu] = useState(false)
  const [treeW, setTreeW] = useState(() => Number(localStorage.getItem(TREE_W_KEY)) || 260)
  const draggingRef = useRef(false)
  const [caps, setCaps] = useState<EntryCaps>({ hasPath: false, canEdit: false, saving: false, mode: 'view' })

  useEffect(() => on(EVT_ENTRY_CAPS, (p) => setCaps(p as EntryCaps)), [])

  // 树拖拽调宽（desktop）
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!draggingRef.current) return
      const w = Math.min(480, Math.max(180, e.clientX))
      setTreeW(w)
    }
    const onUp = () => {
      if (draggingRef.current) {
        draggingRef.current = false
        localStorage.setItem(TREE_W_KEY, String(treeW))
      }
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  }, [treeW])

  if (loggedOut || (!user && loading)) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner className="h-6 w-6" />
      </div>
    )
  }
  if (!user) return null // useAuth 已处理跳转

  const openEntry = (p: string, m: 'view' | 'edit' = 'view') => {
    setSearchParams({ path: p, mode: m })
    setDrawerOpen(false)
  }

  const segments = activePath ? splitPath(activePath) : []

  const breadcrumb = (
    <nav className="flex min-w-0 items-center gap-1 overflow-hidden text-sm text-zinc-500">
      {location.pathname === '/admin/users' && <span className="font-medium">系统管理</span>}
      {location.pathname === '/search' && <span className="font-medium">搜索</span>}
      {location.pathname.startsWith('/h/') && (
        <>
          <span className="truncate font-medium">{decodeURIComponent(location.pathname.slice(3))}</span>
          <span>/</span>
          <span className="font-medium">历史</span>
        </>
      )}
      {activePath &&
        segments.map((seg, i) => (
          <span key={i} className="flex min-w-0 items-center gap-1">
            {i > 0 && <span>/</span>}
            {i === segments.length - 1 ? (
              <span className="truncate font-medium text-zinc-800 dark:text-zinc-200">{seg}</span>
            ) : (
              <button
                className="truncate hover:underline"
                onClick={() => openEntry(joinPath(...segments.slice(0, i + 1)))}
              >
                {seg}
              </button>
            )}
          </span>
        ))}
    </nav>
  )

  const tree = (
    <TreePanel
      activePath={activePath}
      onOpen={(p) => openEntry(p, 'view')}
      onOpenEdit={(p) => openEntry(p, 'edit')}
      onReopen={(p) => openEntry(p, mode)}
      onOpenHistory={(p) => {
        setDrawerOpen(false)
        navigate(`/h/${encodeURIComponent(p)}`)
      }}
    />
  )

  return (
    <div className="flex h-full flex-col">
      {/* 顶栏 */}
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-zinc-200 px-3 dark:border-zinc-800">
        <button
          className="kb-touch rounded-lg p-2 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          onClick={() => {
            if (isMobile()) setDrawerOpen((v) => !v)
            else setTreeCollapsed((v) => !v)
          }}
          aria-label="切换目录树"
        >
          {/* list-tree：右侧层级横线 = 目录树结构本身 */}
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M21 6H9" />
            <path d="M21 12H9" />
            <path d="M21 18H9" />
            <path d="M3 6h4v4" />
            <path d="M7 12v6" />
            <path d="M3 18h4" />
          </svg>
        </button>
        <Link to="/" className="mr-1 hidden font-bold sm:block" title="Knowledge Base">
          KB
        </Link>
        <div className="min-w-0 flex-1">{breadcrumb}</div>
        <form
          className="hidden md:block"
          onSubmit={(e) => {
            e.preventDefault()
            const q = (new FormData(e.currentTarget).get('q') as string)?.trim()
            if (q) navigate(`/search?q=${encodeURIComponent(q)}`)
          }}
        >
          <input
            name="q"
            placeholder="搜索… (回车)"
            className="w-44 rounded-lg border border-zinc-300 bg-transparent px-3 py-1.5 text-sm outline-none focus:w-60 focus:border-indigo-500 dark:border-zinc-600"
          />
        </form>
        {location.pathname === '/' && activePath && (
          <div className="flex overflow-hidden rounded-lg border border-zinc-300 text-xs dark:border-zinc-600">
            <button
              className={
                'px-2.5 py-1.5 ' + (mode === 'view' ? 'bg-indigo-600 text-white' : 'hover:bg-zinc-100 dark:hover:bg-zinc-800')
              }
              disabled={mode === 'edit' && caps.saving}
              title={mode === 'edit' && caps.saving ? '正在保存…' : mode === 'edit' ? '保存未保存内容后查看' : '查看'}
              onClick={() => {
                // 经内容区处理：编辑 → 查看前必须先落盘（EntryArea 负责）
                if (mode !== 'view') emit(EVT_TOGGLE_MODE)
              }}
            >
              查看
            </button>
            <button
              className={
                'px-2.5 py-1.5 ' + (mode === 'edit' ? 'bg-indigo-600 text-white' : 'hover:bg-zinc-100 dark:hover:bg-zinc-800')
              }
              disabled={mode === 'view' && (!caps.canEdit || caps.saving)}
              title={mode === 'view' && !caps.canEdit ? '内容尚未加载完成' : '编辑'}
              onClick={() => {
                if (mode !== 'edit') emit(EVT_TOGGLE_MODE)
              }}
            >
              编辑
            </button>
          </div>
        )}
        {location.pathname === '/' && activePath && (
          <Link
            to={`/h/${encodeURIComponent(activePath)}`}
            className="kb-touch rounded-lg p-2 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            title="版本历史"
          >
            🕘
          </Link>
        )}
        <button
          className="kb-touch rounded-lg p-2 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          onClick={cycle}
          title="切换主题"
          aria-label="切换主题"
        >
          {isDark ? '🌙' : '☀️'}
        </button>
        <div className="relative">
          <button
            className="kb-touch flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
            onClick={() => setUserMenu((v) => !v)}
          >
            👤 <span className="hidden max-w-24 truncate sm:block">{user.username}</span>
          </button>
          <Dropdown open={userMenu} onClose={() => setUserMenu(false)}>
            <div className="border-b border-zinc-200 px-3.5 py-2 text-xs text-zinc-500 dark:border-zinc-700">
              {user.username} {user.is_admin && '（管理员）'}
            </div>
            {user.is_admin && (
              <Link
                to="/admin/users"
                className="block px-3.5 py-2 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-700"
                onClick={() => setUserMenu(false)}
              >
                系统管理
              </Link>
            )}
            <Link
              to="/search"
              className="block px-3.5 py-2 text-sm hover:bg-zinc-100 md:hidden dark:hover:bg-zinc-700"
              onClick={() => setUserMenu(false)}
            >
              搜索
            </Link>
            <button
              className="block w-full px-3.5 py-2 text-left text-sm text-rose-600 hover:bg-zinc-100 dark:hover:bg-zinc-700"
              onClick={() => {
                setUserMenu(false)
                void logout()
              }}
            >
              登出
            </button>
          </Dropdown>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* desktop 树 */}
        <aside
          className="hidden shrink-0 border-r border-zinc-200 md:block dark:border-zinc-800"
          style={{ width: treeCollapsed ? 0 : treeW, display: treeCollapsed ? 'none' : 'block' }}
        >
          {tree}
        </aside>
        {!treeCollapsed && (
          <div
            className="hidden w-1 cursor-col-resize bg-transparent hover:bg-indigo-400 md:block"
            onPointerDown={() => {
              draggingRef.current = true
            }}
          />
        )}

        {/* mobile 抽屉 */}
        {drawerOpen && (
          <div className="fixed inset-0 z-[85] md:hidden" role="dialog" aria-label="目录树">
            <div className="absolute inset-0 bg-black/40" onClick={() => setDrawerOpen(false)} />
            <div className="absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-white shadow-2xl dark:bg-zinc-900">
              <TreePanel
                activePath={activePath}
                onOpen={(p) => openEntry(p, 'view')}
                onOpenEdit={(p) => openEntry(p, 'edit')}
                onReopen={(p) => {
                  setDrawerOpen(false)
                  openEntry(p, mode)
                }}
                onOpenHistory={(p) => {
                  setDrawerOpen(false)
                  navigate(`/h/${encodeURIComponent(p)}`)
                }}
              />
            </div>
          </div>
        )}

        <main className="kb-scroll min-w-0 flex-1 overflow-auto">
          <Outlet />
        </main>
      </div>
    </div>
  )
}

function isMobile(): boolean {
  return window.matchMedia('(max-width: 767px)').matches
}
