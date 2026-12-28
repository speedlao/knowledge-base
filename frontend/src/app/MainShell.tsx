import { useEffect, useRef, useState } from 'react'
import { Link, Outlet, useNavigate, useSearchParams, useLocation } from 'react-router-dom'
import { useAuth } from '../features/auth/useAuth'
import { ChangePasswordDialog } from '../features/auth/ChangePasswordDialog'
import { Spinner } from '../shared/ui/bits'
import { Dropdown } from '../shared/ui/Menu'
import { useTheme } from './theme'
import { TreePanel } from '../features/tree/TreePanel'
import { joinPath, splitPath } from '../shared/lib/paths'
import { EVT_ENTRY_CAPS, EVT_TOGGLE_MODE, emit, on, type EntryCaps } from '../shared/lib/bus'
import {
  IconChevronLeft,
  IconClock,
  IconListTree,
  IconMoon,
  IconMore,
  IconSearch,
  IconSun,
  IconUser,
} from '../shared/ui/icons'

const TREE_W_KEY = 'kb:treew'

function useIsMobile(): boolean {
  const [m, setM] = useState(() => window.matchMedia('(max-width: 767px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)')
    const fn = (e: MediaQueryListEvent) => setM(e.matches)
    mq.addEventListener('change', fn)
    return () => mq.removeEventListener('change', fn)
  }, [])
  return m
}

/** 查看/编辑分段按钮（桌面与移动顶栏共用） */
function ModeToggle({ mode, caps, disabledEditTitle }: { mode: 'view' | 'edit'; caps: EntryCaps; disabledEditTitle?: string }) {
  return (
    <div className="flex shrink-0 overflow-hidden rounded-lg border border-zinc-300 text-xs dark:border-zinc-600">
      <button
        className={'px-2.5 py-1.5 ' + (mode === 'view' ? 'bg-indigo-600 text-white' : 'hover:bg-zinc-100 dark:hover:bg-zinc-800')}
        disabled={mode === 'edit' && caps.saving}
        title={mode === 'edit' && caps.saving ? '正在保存…' : '查看'}
        onClick={() => {
          if (mode !== 'view') emit(EVT_TOGGLE_MODE)
        }}
      >
        查看
      </button>
      <button
        className={'px-2.5 py-1.5 ' + (mode === 'edit' ? 'bg-indigo-600 text-white' : 'hover:bg-zinc-100 dark:hover:bg-zinc-800')}
        disabled={mode === 'view' && (!caps.canEdit || caps.saving)}
        title={mode === 'view' && !caps.canEdit ? (disabledEditTitle ?? '内容尚未加载完成') : '编辑'}
        onClick={() => {
          if (mode !== 'edit') emit(EVT_TOGGLE_MODE)
        }}
      >
        编辑
      </button>
    </div>
  )
}

export function MainShell() {
  const { user, loading, logout, loggedOut } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  const { isDark, cycle } = useTheme()
  const isMob = useIsMobile()

  const activePath = location.pathname === '/' ? searchParams.get('path') : null
  const mode = searchParams.get('mode') === 'edit' ? 'edit' : 'view'

  const [treeCollapsed, setTreeCollapsed] = useState(false)
  const [userMenu, setUserMenu] = useState(false)
  const [moreMenu, setMoreMenu] = useState(false)
  const [changePwd, setChangePwd] = useState(false)
  const [treeW, setTreeW] = useState(() => Number(localStorage.getItem(TREE_W_KEY)) || 260)
  const draggingRef = useRef(false)
  const [caps, setCaps] = useState<EntryCaps>({ hasPath: false, canEdit: false, saving: false, mode: 'view' })

  useEffect(() => on(EVT_ENTRY_CAPS, (p) => setCaps(p as EntryCaps)), [])

  // mobile 禁页面级双指缩放（iOS 无视 user-scalable=no，只能拦 gesture* 事件）；
  // 阅读缩放过载已有自己的 A−/A+，浏览器级缩放只会误触破坏布局
  useEffect(() => {
    if (!isMob) return
    const block = (e: Event) => e.preventDefault()
    const gestures = ['gesturestart', 'gesturechange', 'gestureend'] as const
    for (const g of gestures) document.addEventListener(g, block)
    return () => {
      for (const g of gestures) document.removeEventListener(g, block)
    }
  }, [isMob])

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

  const atHome = location.pathname === '/'
  const onEntry = atHome && !!activePath
  const routeTitle = !atHome
    ? location.pathname === '/admin/users'
      ? '系统管理'
      : location.pathname === '/search'
        ? '搜索'
        : location.pathname === '/deleted'
          ? '最近删除'
        : location.pathname.startsWith('/h/')
          ? '版本历史'
          : null
    : null
  const entryName = activePath ? splitPath(activePath).at(-1) ?? activePath : null

  // 子路由（/search、/deleted、/h/*、/admin）上打开条目必须钉回 home 路由；
  // 纯 setSearchParams 会把 query 叠加在当前 pathname 上（如 /deleted?path=…）
  const openEntry = (p: string, m: 'view' | 'edit' = 'view') => {
    if (location.pathname === '/') {
      setSearchParams({ path: p, mode: m })
    } else {
      navigate({ pathname: '/', search: new URLSearchParams({ path: p, mode: m }).toString() })
    }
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
      onCloseEntry={() => setSearchParams({})}
      onOpenEdit={(p) => openEntry(p, 'edit')}
      onReopen={(p) => openEntry(p, mode)}
      onOpenHistory={(p) => navigate(`/h/${encodeURIComponent(p)}`)}
    />
  )

  const iconBtn = 'kb-touch rounded-lg p-2 hover:bg-zinc-100 dark:hover:bg-zinc-800'

  /** mobile「更多」菜单：收纳低频操作，保证顶栏最多 4 个元素 */
  const moreDropdown = (
    <div className="relative">
      <button className={iconBtn} onClick={() => setMoreMenu((v) => !v)} aria-label="更多操作">
        <IconMore />
      </button>
      <Dropdown open={moreMenu} onClose={() => setMoreMenu(false)}>
        <div className="border-b border-zinc-200 px-3.5 py-2 text-xs text-zinc-500 dark:border-zinc-700">
          {user.username} {user.is_admin && '（管理员）'}
        </div>
        {onEntry && activePath && (
          <Link
            to={`/h/${encodeURIComponent(activePath)}`}
            className="block px-3.5 py-2 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-700"
            onClick={() => setMoreMenu(false)}
          >
            版本历史
          </Link>
        )}
        {!atHome && location.pathname !== '/search' && (
          <Link
            to="/search"
            className="block px-3.5 py-2 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-700"
            onClick={() => setMoreMenu(false)}
          >
            搜索
          </Link>
        )}
        <button
          className="block w-full px-3.5 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-700"
          onClick={() => {
            setMoreMenu(false)
            cycle()
          }}
        >
          {isDark ? '浅色模式' : '深色模式'}
        </button>
        <button
          className="block w-full px-3.5 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-700"
          onClick={() => {
            setMoreMenu(false)
            setChangePwd(true)
          }}
        >
          修改密码
        </button>
        {user.is_admin && (
          <Link
            to="/admin/users"
            className="block px-3.5 py-2 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-700"
            onClick={() => setMoreMenu(false)}
          >
            系统管理
          </Link>
        )}
        <button
          className="block w-full px-3.5 py-2 text-left text-sm text-rose-600 hover:bg-zinc-100 dark:hover:bg-zinc-700"
          onClick={() => {
            setMoreMenu(false)
            void logout()
          }}
        >
          登出
        </button>
      </Dropdown>
    </div>
  )

  const backBtn = (to: number | string) => (
    <button className={iconBtn + ' -ml-1'} onClick={() => navigate(to as never)} aria-label="返回">
      <IconChevronLeft />
    </button>
  )

  return (
    <div className="flex h-full flex-col">
      {changePwd && <ChangePasswordDialog onClose={() => setChangePwd(false)} />}
      {/* 顶栏 */}
      <header className="flex h-12 shrink-0 items-center gap-1.5 border-b border-zinc-200 px-3 dark:border-zinc-800 sm:gap-2">
        {isMob ? (
          /* ── mobile：双屏 app 模型，顶栏至多「导航 + 标题 + 1~2 操作」── */
          <>
            {onEntry ? (
              <>
                <button
                  className={iconBtn + ' -ml-1'}
                  onClick={() => setSearchParams({})}
                  aria-label="返回目录"
                >
                  <IconChevronLeft />
                </button>
                <span className="min-w-0 truncate text-sm font-medium text-zinc-800 dark:text-zinc-100">
                  {entryName}
                </span>
                <div className="min-w-0 flex-1" />
                <ModeToggle mode={mode} caps={caps} />
              </>
            ) : (
              <>
                {routeTitle && !atHome ? (
                  backBtn(-1)
                ) : null}
                {routeTitle ? (
                  <>
                    <span className="min-w-0 truncate text-sm font-medium">{routeTitle}</span>
                    <div className="min-w-0 flex-1" />
                  </>
                ) : (
                  <>
                    <Link to="/" className="flex items-center gap-2" title="Knowledge Base">
                      <span className="flex h-6 w-6 items-center justify-center rounded-md bg-indigo-600 text-[11px] font-bold text-white">
                        KB
                      </span>
                      <span className="text-[15px] font-semibold">Knowledge Base</span>
                    </Link>
                    <div className="min-w-0 flex-1" />
                    <Link to="/search" className={iconBtn + ' -mr-1 flex items-center justify-center'} aria-label="搜索">
                      <IconSearch />
                    </Link>
                  </>
                )}
              </>
            )}
            {moreDropdown}
          </>
        ) : (
          /* ── desktop：完整顶栏（原布局）── */
          <>
            <button
              className={iconBtn}
              onClick={() => setTreeCollapsed((v) => !v)}
              aria-label="切换目录树"
            >
              <IconListTree />
            </button>
            <Link to="/" className="mr-1 font-bold" title="Knowledge Base">
              KB
            </Link>
            <div className="min-w-0 flex-1">{breadcrumb}</div>
            <form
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
            {onEntry && <ModeToggle mode={mode} caps={caps} />}
            {onEntry && activePath && (
              <Link to={`/h/${encodeURIComponent(activePath)}`} className={iconBtn + ' flex items-center justify-center'} title="版本历史">
                <IconClock />
              </Link>
            )}
            <button className={iconBtn} onClick={cycle} title="切换主题" aria-label="切换主题">
              {isDark ? <IconMoon /> : <IconSun />}
            </button>
            <div className="relative">
              <button
                className="kb-touch flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800"
                onClick={() => setUserMenu((v) => !v)}
              >
                <IconUser /> <span className="max-w-24 truncate">{user.username}</span>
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
                <button
                  className="block w-full px-3.5 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-700"
                  onClick={() => {
                    setUserMenu(false)
                    setChangePwd(true)
                  }}
                >
                  修改密码
                </button>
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
          </>
        )}
      </header>

      <div className="flex min-h-0 flex-1">
        {isMob ? (
          /* mobile：目录即首页（全屏），打开条目则整屏切换，无遮罩抽屉 */
          atHome && !activePath ? (
            <div className="flex min-w-0 flex-1 flex-col">{tree}</div>
          ) : (
            <main className="kb-scroll min-w-0 flex-1 overflow-auto pb-[env(safe-area-inset-bottom)]">
              <Outlet />
            </main>
          )
        ) : (
          <>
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
            <main className="kb-scroll min-w-0 flex-1 overflow-auto">
              <Outlet />
            </main>
          </>
        )}
      </div>
    </div>
  )
}
