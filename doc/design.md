# Knowledge Base 1.0 设计文档

> 依据 [plan.md](./plan.md) 编写。状态：待评审。
> 范围：1.0 交付一个多用户的 Markdown 知识库/笔记系统的最小可用闭环。

---

## 1. 概述

Knowledge Base 是一个多用户笔记/知识库系统：

- 一切内容皆为 **entry** = 一个 `.md` 文件；
- 内容存储在**文件系统**上，以 **git repo** 做版本管理；
- 数据目录第一层为**用户**，第二层起为用户自维护目录；
- 前端为 **Web**（响应式，覆盖 desktop / mobile）；
- entry 两种形态：**view**（前端渲染 Markdown）/ **edit**（纯文本编辑）。

### 1.1 1.0 目标（Must have）

| # | 能力 |
|---|------|
| G1 | 账号体系：admin 创建/管理用户，用户名+密码登录，会话管理 |
| G2 | 用户空间：树形目录浏览、文件夹创建/重命名/删除 |
| G3 | entry CRUD：创建、查看（渲染）、编辑（纯文本）、删除、移动/重命名 |
| G4 | 版本管理：每次保存自动 git commit；查看单条 entry 历史、任意版本内容、diff、恢复 |
| G5 | 基础搜索：按文件名 + 内容关键字（子串级） |
| G6 | 响应式 UI + PWA 可安装（desktop / mobile 一套代码） |
| G7 | 单容器部署（后端同时托管 API 与前端构建产物） |

### 1.2 1.0 非目标（Out of scope）

- 用户间共享、协作编辑、细粒度权限（所有数据仅本人可见，**admin 亦不读取用户内容**，仅管理账号）；
- 图片/附件上传（**已确认列入 1.1**，1.0 仅支持 Markdown 外链图片）；
- 富文本/WYSIWYG 编辑、双链、标签、知识图谱；
- 全文检索排序、搜索引擎级相关性；
- 远端 git 同步（push/pull 外部 remote）；
- 原生 App（用 PWA 覆盖）。

---

## 2. 决策记录

| 决策点 | 结论 | 理由 / 代价 |
|--------|------|-------------|
| 前端技术栈 | **React + TypeScript + Vite** | 编辑器（CodeMirror 6）与 Markdown 渲染生态最成熟 |
| git 粒度 | **全局单 repo**（`data/` 整体一个 repo，第一层 `users/<username>/`） | 单一仓库便于整体备份与审计；代价是 git 写操作需全局串行（见 §5.4） |
| 账号产生方式 | **仅 admin 创建用户**，无公开注册 | 面向小团队/自托管；首个 admin 由 CLI 引导创建 |
| 附件 | **1.0 不含，列入 1.1** | 保持 entry 纯 `.md`、收敛攻击面与工作量 |
| 后端框架 | FastAPI + Uvicorn（Python 3.13, uv 管理） | 与现有 backend 骨架一致；async、OpenAPI 免费获得 |
| 认证方式 | 服务端 Session + httpOnly Cookie（随机 token 存库） | 同源 SPA 最简且安全；无 JWT 续期/吊销烦恼 |
| 元数据库 | SQLite（只存 users/sessions，**不存内容**） | 内容唯一真相源 = 文件系统 + git，避免双写不一致 |
| git 操作方式 | 子进程调用系统 `git` CLI | 行为最可预期；封装在 GitService 后可替换 pygit2 |

---

## 3. 总体架构

```
┌────────────────────── 浏览器 (Desktop / Mobile) ──────────────────────┐
│  React SPA (Vite + TS + Tailwind, PWA manifest)                       │
│  [目录树侧栏] │ [entry view: Markdown 渲染] │ [entry edit: CodeMirror]  │
│  [历史/diff] [搜索] [admin 面板]                                        │
└───────────────────────────────┬────────────────────────────────────────┘
                        HTTP/JSON  /api/*   (session cookie, 同源)
┌───────────────────────────────┴────────────────────────────────────────┐
│  FastAPI (uvicorn, 1.0 假定单 worker)                                   │
│   api routers ──► services                                              │
│     auth / admin users      ──► AuthService · UserService ──► SQLite    │
│     tree / entries / move   ──► EntryService ──► PathGuard              │
│     history / diff / restore──► HistoryService ─┐                        │
│     search                  ──► SearchService   │                        │
│                                                 ▼                        │
│                                     GitService（全局写锁 + git CLI）      │
└────────────────────┬──────────────────────────────┬──────────────────────┘
              KB_DB_PATH (kb.db)              KB_DATA_DIR（单个 git repo）
              users / sessions                 └─ users/<username>/**.md
```

生产部署为单容器：uvicorn 托管 `/api/*`，并以静态文件方式托管前端构建产物（SPA fallback）。

---

## 4. 数据设计

### 4.1 存储布局

```
/var/lib/kb/                  # KB_ROOT，可配置
├── kb.db                     # SQLite：仅 users / sessions（repo 外，避免自跟踪）
└── data/                     # ← 单个 git repo（KB_DATA_DIR）
    └── users/
        └── <username>/       # 第一层=用户（由系统管理）
            ├── 随手记.md      # 第二层起完全由用户自维护（任意目录深度）
            └── 项目/方案A.md
```

- `<username>` 白名单 `[a-z0-9_-]{2,32}`，直接作为目录名 ⇒ 天然路径安全；
- git 仓库初始化时设置 `core.quotepath=false`（中文文件名可读的 log/ls-files 输出）。

### 4.2 entry 规则

| 项 | 规则 |
|----|------|
| 扩展名 | 必须 `.md`（大小写不敏感，入库统一小写） |
| 单文件大小 | ≤ `KB_MAX_ENTRY_BYTES`（默认 2 MB） |
| 路径长度 | 单段 ≤ 200 字符，全路径 ≤ 500 字符 |
| 路径字符 | Unicode 字母/数字/`-_. 空格（NFC 规范化）；禁止其余字符 |
| 禁止 | `..`、绝对路径、反斜杠、NUL；任何以 `.` 开头的段（含 `.git`）；段名前后空白 |
| 空文件 | 允许（先建后写是正常流程） |

> 标题约定：1.0 无 frontmatter，UI 以文件名（去 `.md`）为标题；正文首个 `#` 仅作渲染。

### 4.3 SQLite Schema

```sql
users (
  id            INTEGER PRIMARY KEY,
  username      TEXT UNIQUE NOT NULL,        -- 白名单校验，见 §4.1
  password_hash TEXT NOT NULL,               -- Argon2id
  is_admin      INTEGER NOT NULL DEFAULT 0,
  is_active     INTEGER NOT NULL DEFAULT 1,  -- 软禁用；禁用即无法登录/写库
  created_at    TEXT NOT NULL,
  disabled_at   TEXT
)
sessions (
  id           INTEGER PRIMARY KEY,
  token_hash   TEXT UNIQUE NOT NULL,         -- SHA-256(随机 32B token)
  user_id      INTEGER NOT NULL REFERENCES users(id),
  created_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at   TEXT NOT NULL,                -- 滑动续期 KB_SESSION_TTL_DAYS=30
  user_agent   TEXT
)
```

ORM：SQLAlchemy 2.0；1.0 用 `create_all` 建表，Alembic 待 schema 稳定后引入。

### 4.4 git 提交策略

- **每次写操作 = 一个原子 commit**（保存、删除、移动、恢复、建目录）；
- commit 串行执行（全局写锁，§5.4），命令序列：
  ```
  git -c user.name=<username> -c user.email=<username>@knowledge-base.local \
      add -A -- <paths> && git commit -m <message> -- <paths>
  ```
  使用 pathspec（`--only` 模式）只提交本次涉及路径，杜绝不同用户变更被串进同一 commit；
- message 规范：`update: <path>` / `create: <path>` / `delete: <path>` / `move: <from> -> <to>` / `restore: <path> @<short_sha>`，可带用户自定义摘要；
- 文件写入与 git 操作在同一临界区内完成，失败则回滚（写临时文件→rename→add→commit；commit 失败删除临时文件）。

---

## 5. 后端设计

### 5.1 模块布局（backend/src/backend/）

```
backend/
├── main.py            # app 工厂、路由挂载、SPA 静态托管
├── config.py          # pydantic-settings（env 前缀 KB_）
├── cli.py             # kb create-user / list-users / set-password
├── db.py              # engine/session、SQLAlchemy models
├── api/
│   ├── auth.py        # login / logout / me
│   ├── admin.py       # 用户管理（admin only）
│   ├── tree.py        # 目录树
│   ├── entries.py     # entry CRUD / move
│   ├── folders.py     # 目录 CRUD
│   ├── history.py     # history / content@commit / diff / restore
│   └── search.py      # 搜索
├── services/
│   ├── auth.py        # 登录、会话签发/校验/滑动续期
│   ├── users.py       # 用户 CRUD、密码策略
│   ├── entries.py     # 业务编排：校验→锁→写文件→git commit
│   ├── history.py     # git log / show / diff / restore
│   ├── search.py      # 遍历+子串匹配
│   └── git.py         # GitService：封装 git CLI + 全局写锁
└── security/
    ├── passwords.py   # argon2id
    ├── sessions.py    # token 生成/哈希/cookie
    └── pathguard.py   # PathGuard（唯一路径出入口，重点测试对象）
```

### 5.2 REST API

约定：全部 `/api/*`；JSON；错误体 `{ "error": { "code", "message", "details?" } }`；
`<path>` 一律为**用户空间相对路径**（不含 `users/<username>` 前缀），URL 编码传递。

**Auth**

| 方法 | 路径 | 说明 |
|------|------|------|
| POST | `/api/auth/login` | `{username,password}` → Set-Cookie `kb_session` |
| POST | `/api/auth/logout` | 销毁当前会话 |
| GET  | `/api/me` | `{username,is_admin}` |

**Admin（仅 admin）**

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/admin/users` | 用户列表（不含敏感字段） |
| POST | `/api/admin/users` | `{username,password,is_admin}` 创建（同时初始化其目录） |
| PATCH | `/api/admin/users/{username}` | `{password?,is_active?}` 重置密码/启停 |

**Entries / Tree**

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/tree` | 用户空间完整树（1.0 全量返回；上限 5000 节点、深度 12） |
| GET | `/api/entries/{path}` | `{path,content,etag,size,mtime,last_commit}` |
| PUT | `/api/entries/{path}` | 创建/更新；body `{content,message?,base_etag?}`；ETag 乐观锁（§5.3） |
| DELETE | `/api/entries/{path}` | 删除 entry（commit: delete） |
| POST | `/api/entries/move` | `{from,to}`；entry 与目录通用，仅限本人空间内 |
| POST | `/api/folders` | `{path}` 创建目录（git 不跟踪空目录 ⇒ 落一个 `.keep`，删除目录时随删） |
| DELETE | `/api/folders/{path}` | 删除目录；非空需 `?recursive=true` |

**History / Search**

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/entries/{path}/history?limit&offset` | `git log --follow` → `[{sha,author,date,message}]` |
| GET | `/api/entries/{path}/history/{sha}` | `git show` 该版本内容（sha 需属于当前用户该路径） |
| GET | `/api/entries/{path}/diff?from&to` | unified diff（缺省 to=HEAD） |
| POST | `/api/entries/{path}/restore` | `{sha}` 恢复指定版本（作为新 commit） |
| GET | `/api/search?q=&limit` | 文件名 + 内容子串匹配（大小写不敏感），返回 `{path,line?,preview}`，上限 200 条 |

**状态码约定**：401 未登录 / 403 无权限 / 404 不存在 / 409 ETag 冲突（返回服务器最新 `content+etag`）/ 413 超大小 / 422 路径或内容非法 / 429 认证接口限流。

### 5.3 并发与冲突

- **跨用户**：git 写操作全局串行（单 repo 决定，见 §5.4）；不同用户的文件 I/O 天然隔离。
- **同用户多端**：entry 读取时返回 `etag = 该 blob 的 git sha`（内容哈希）。PUT 携带 `base_etag` 时校验：
  当前 HEAD 中该文件 blob sha ≠ base_etag ⇒ **409**，响应携带服务器当前内容，由前端弹窗让用户选择「覆盖 / 以服务器为准 / 复制本地」。1.0 不做自动三方合并。

### 5.4 GitService 与全局写锁

- 所有改库动作（add/commit/mv/restore）持有一把**全局写锁**后执行：
  进程内 `asyncio.Lock` + 进程间 `fcntl.flock(KB_DATA_DIR/.kb.lock)`，1.0 部署约束为**单 uvicorn worker**；
- 读操作（log/show/diff/ls-files）不加锁（git 读自身一致）；
- git 环境固定：`GIT_OPTIONAL_LOCKS=0`、`core.quotepath=false`、UTF-8 locale；
- 启动时校验/初始化 repo（`git init` + root commit 占位 `.gitattributes` 统一 LF）。

### 5.5 PathGuard（安全核心，独立单测）

`resolve(user, relpath) -> Path`，任何 API 触碰路径必经此处：

1. URL 解码 → NFC 规范化 → `\\` 视作非法字符拒绝；
2. 拒绝绝对路径、`..`、空段、段以 `.` 开头、NUL、控制字符；
3. 逐段过字符白名单（§4.2）；
4. `root = KB_DATA_DIR/users/<username>`，`resolve()` 后必须 `is_relative_to(root)`（防 symlink 逃逸：逐级校验无 symlink）；
5. 目标为已存在文件时二次校验 `lstat` 非 symlink。

### 5.6 认证与安全

- 密码：Argon2id（argon2-cffi 默认参数）；最低 8 位，无复杂度强制；
- 会话：32B `secrets.token_urlsafe`，库中仅存 SHA-256；Cookie `HttpOnly; SameSite=Lax; Secure(prod)`，滑动过期 30 天；
- CSRF：同源 + SameSite=Lax，且**写方法要求携带自定义头 `X-KB-Client`**（跨站表单无法附带）；
- 限流：登录接口按 IP+用户名 计数（进程内令牌桶即可），失败 5 次锁 15 分钟；
- 用户枚举防护：登录失败统一「用户名或密码错误」。

### 5.7 配置（env，前缀 `KB_`）

```
KB_DATA_DIR=/var/lib/kb/data      # git repo 根
KB_DB_PATH=/var/lib/kb/kb.db
KB_SESSION_TTL_DAYS=30
KB_MAX_ENTRY_BYTES=2097152
KB_MAX_TREE_NODES=5000
KB_SEARCH_MAX_RESULTS=200
KB_STATIC_DIR=                    # 前端构建产物目录；为空则不托管 SPA
```

---

## 6. 前端设计

### 6.1 技术栈

| 关注点 | 选型 |
|--------|------|
| 框架 | React 19 + TypeScript + Vite |
| 路由 | react-router v7（declarative 模式） |
| 服务端状态 | TanStack Query（缓存/失效/重试） |
| 渲染 | react-markdown + remark-gfm + rehype-slug + rehype-sanitize + shiki 代码高亮 |
| 编辑器 | CodeMirror 6（markdown 语法着色，但**纯文本编辑**定位，无 WYSIWYG） |
| 样式 | Tailwind CSS（含 `dark:` 双主题） |
| PWA | vite-plugin-pwa（可安装 + shell 资源缓存） |

### 6.2 路由与页面

| 路由 | 页面 | 说明 |
|------|------|------|
| `/login` | 登录 | 仅用户名/密码 |
| `/` → `/e/<path>` | 主界面 | 左树右内容；`mode=view|edit` 由查询参数控制 |
| `/h/<path>` | entry 历史 | commit 列表 + 版本预览 + diff + 恢复 |
| `/search?q=` | 搜索结果 | 点击进 entry 并高亮命中词 |
| `/admin/users` | 用户管理 | 仅 admin 可见入口 |

### 6.3 主界面布局（entry 两形态）

```
┌──────────────────────────────────────────────┐
│ 顶栏: [☰/🌲 树] [面包屑]      [🔍] [view✎edit] [👤] │
├────────────┬─────────────────────────────────┤
│ 目录树      │  view: 渲染后的 Markdown（TOC 侧浮）│
│ (懒加载/虚拟)│  edit: CodeMirror 纯文本            │
│ 右键/长按菜单│  状态栏: 未保存● / 已保存 ✓ / 行数   │
└────────────┴─────────────────────────────────┘
```

- **view ⇄ edit 切换**即 plan.md 的两种形态；edit → view 前强制落盘；
- 保存：`Ctrl/Cmd+S` 手动 + 停止输入 3s 自动保存（dirty 时）；保存成功更新 etag；
- 409 冲突弹窗：本地/服务器双栏对照 + 「覆盖 / 放弃本地 / 复制本地」；
- 目录树：新建 entry、新建目录、重命名、删除（确认框）、拖拽移动（desktop；1.0 可用菜单「移动到…」替代）；
- **mobile**（< 768px）：树为抽屉；editor 全屏、状态栏吸底；触控目标 ≥ 44px；表格/代码块横向滚动。

### 6.4 渲染管线（view 形态）

`source → remark-gfm → rehype-sanitize(白名单) → rehype-slug(锚点/TOC) → shiki(代码块)`

- sanitize 白名单：禁 `<script>/<iframe>/事件属性/javascript: URI`；
- 特性：GFM 表格/任务列表/删除线、代码高亮、锚点、图片懒加载（外链图片直接显示）；
- 1.0 不渲染原始 HTML（`skipHtml`），免 XSS 审计面最小。

### 6.5 客户端目录约定（frontend/src/）

```
app/        # router、providers、主题、PWA 注册
features/
  auth/     # 登录页、useMe、会话失效全局跳登录
  tree/     # 树组件 + 文件操作 mutation hooks
  entry/    # view 与 edit 两形态、保存/冲突处理
  history/  # 历史列表、diff、恢复
  search/   # 搜索页与高亮
  admin/    # 用户管理
shared/     # api client(fetch 封装+错误体解析)、hooks、组件(ui 原子件)
```

---

## 7. 测试策略

| 层 | 内容 |
|----|------|
| 后端单测 | **PathGuard 全量边界用例**（穿越/symlink/非法字符/规范化）、GitService（tmp repo：提交/回滚/pathspec 隔离/中文路径） |
| 后端集成 | httpx AsyncClient + 临时 KB_DATA_DIR/KB_DB：登录、权限矩阵（admin vs user）、entry CRUD、ETag 409、history/restore、search |
| 并发 | 同用户双客户端交叉保存必现 409；多用户并发写不产生交叉 commit（锁断言） |
| 前端 | vitest：渲染管线 sanitize 用例、etag/保存状态机 |
| E2E（M5） | Playwright 冒烟：登录→建树→建 entry→编辑保存→view 渲染→历史恢复→搜索 |

CI（GitHub Actions）：`uv run pytest` + `pnpm build` 两 job；后端覆盖率目标 services/security ≥ 90%。

---

## 8. 仓库结构（目标态）

```
knowledge-base/
├── backend/                  # 既有 uv 项目（Python 3.13）
│   ├── src/backend/…         # §5.1
│   ├── tests/…
│   └── pyproject.toml        # + fastapi uvicorn sqlalchemy argon2-cffi pydantic-settings; dev: pytest httpx ruff
├── frontend/                 # 新增 pnpm + Vite 项目（§6.5）
├── doc/
│   ├── plan.md               # 需求来源（只读）
│   └── design.md             # 本文档
├── deploy/
│   ├── Dockerfile            # 多阶段：node 构建前端 → python 运行
│   └── docker-compose.yml    # 卷挂载 /var/lib/kb
└── README.md
```

后端依赖清单：`fastapi`、`uvicorn[standard]`、`sqlalchemy`、`argon2-cffi`、`pydantic-settings`；dev：`pytest`、`pytest-asyncio`、`httpx`、`ruff`。

---

## 9. 里程碑（每步可验收）

| 里程碑 | 内容 | 验收标准 |
|--------|------|----------|
| **M1 账号地基** | config/db/models、Argon2+session 认证、admin 用户管理 API、`kb` CLI 建管理员 | CLI 建 admin → 登录拿 cookie → 创建普通用户；越权访问 401/403 用例绿 |
| **M2 内容与版本** | GitService+全局锁、PathGuard、tree/entries/folders/move API、保存即 commit | 用 curl 完成 建目录→写 entry→改→移→删，`git log` 中每步一个 author 正确的 commit；PathGuard 用例全绿 |
| **M3 历史与搜索** | history/diff/restore、子串搜索 | 任意历史版本可查看/恢复且生成新 commit；搜索命中文件名与内容 |
| **M4 前端核心** | 脚手架、登录、主布局（树+view+edit）、保存/冲突 UI、响应式 | mobile 视口完成「建 entry→编辑→自动保存→view 渲染」全流程 |
| **M5 补全与交付** | 历史 UI、搜索 UI、admin 面板、PWA、Dockerfile、E2E | 单容器起服务；Playwright 冒烟绿；`docker compose up` 即可用 |

建议交付顺序严格 M1→M5；M2 是本系统技术核心（git 封装+路径安全），测试优先。

---

## 10. 风险与对策

| 风险 | 影响 | 对策 |
|------|------|------|
| 全局单 repo 写锁成瓶颈 | 高并发保存排队 | 1.0 单 worker + 锁持有时间压缩到 ms 级（只包住 git 子进程）；GitService 抽象隔离 git 粒度，将来可平滑迁移 per-user repo 或提交队列，不改 API |
| repo 随用户/文件增长变慢 | log/status 变慢 | `log --follow` 限定 pathspec；树接口全量上限；预留 git gc 定时任务 |
| 中文/特殊文件名 | 编码错乱 | 全链路 UTF-8 + NFC；`core.quotepath=false`；测试集覆盖中文、空格、emoji 文件名 |
| 文件写一半崩溃 | 脏文件混入下次 commit | 临时文件 + 原子 rename；每次写前 `git status --porcelain` 检测脏区并告警拒绝 |
| symlink 逃逸 | 越权读文件 | PathGuard 逐级 lstat 拒绝 symlink；集成测试覆盖 |
| 单 worker 部署被误配多 worker | commit 交叉 | 启动时文件锁探测到多进程即拒绝启动（flock 冲突报错） |

---

## 11. 1.1 路线（预告，不在 1.0 范围）

图片/附件上传与静态服务、frontmatter 元数据与标签、全文搜索（SQLite FTS5 索引，git 仍为真相源）、回收站、远端 git 备份同步、用户空间配额、分享只读链接。

---

## 12. 评审关注点（请确认）

1. admin **不可查看**普通用户内容（G1 决策），是否符合预期？
2. 搜索 1.0 为子串级（无打分排序），是否接受？
3. 移动/重命名走「仅限本人空间内」，跨用户移动不提供，是否接受？
4. 删除无回收站（git 历史即找回手段），是否接受？
