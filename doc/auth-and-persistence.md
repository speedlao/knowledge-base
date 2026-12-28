# 用户鉴权与持久化技术细节

本文描述 Knowledge Base 的认证授权模型与两层持久化存储的实现细节，与代码一一对应；
备份体系的完整设计另见 [backup-plan.md](./backup-plan.md)，整体架构见 [design.md](./design.md)。

## 1. 总览：两层存储

| 层 | 载体 | 内容 | 位置（`Settings`） |
| --- | --- | --- | --- |
| 内容真相源 | 单个 git 仓库（文件系统为工作树） | 条目 `.md`、目录结构、全部历史 | `KB_DATA_DIR`（默认 `var/data`） |
| 元数据库 | SQLite（WAL） | `users`、`sessions` 两张表 | `KB_DB_PATH`（默认 `var/kb.db`，**在 repo 之外**） |

DB 故意放在 repo 外：git 历史永不包含口令哈希/会话令牌，备份包虽整体打包，
但内容层与身份层在存储上正交（备份导入时二者一起原子换入，见 §4.5）。

每个用户的内容隔离靠仓库内路径前缀：`users/<username>/…`（`users_root = data_dir / "users"`）。

## 2. 鉴权

### 2.1 账号与口令

`users` 表（`db.py`）：

| 列 | 类型 | 说明 |
| --- | --- | --- |
| `id` | int PK | |
| `username` | str(32) unique index | 经 `validate_username`（PathGuard）校验——它直接构成文件路径段 |
| `password_hash` | str(255) | Argon2id 编码串 |
| `is_admin` | bool | 两级角色，无 RBAC 细分 |
| `is_active` | bool | 停用即时生效（会话校验时联查） |
| `created_at` / `disabled_at` | datetime | naive UTC（`utcnow()`，SQLite 存取无时区歧义） |

- **哈希算法**：Argon2id（`argon2-cffi` 默认参数，`security/passwords.py`）。
- **防用户枚举**：用户不存在时也执行一次 `_DUMMY_HASH` 校验对齐时序，统一返回
  `401 invalid_credentials`「用户名或密码错误」。
- **口令策略**：仅长度下限 `MIN_PASSWORD_LEN = 8`（`services/users.py`）。策略唯一入口是
  `set_password()`——管理员重置、自助改密、CLI 全部复用它。
- **最后一个管理员保护**：`set_active` / `set_admin` 在降级"最后一个活跃管理员"时抛
  `422 last_admin`，防止系统失去管理入口。
- **创建路径只有两条**：admin API（`/api/admin/users`）与 CLI（`kb create-user`）。
  **无公开注册端点**。创建成功后 `ensure_user_dir()` 建立 `users/<username>/` 目录。

### 2.2 会话

`sessions` 表：`token_hash`（**SHA-256 hex，唯一索引**）、`user_id` FK、`created_at`、
`last_seen_at`、`expires_at`、`user_agent`（截断 255）。

- **令牌**：`secrets.token_urlsafe(32)`（256 bit 熵）。**库中永不存明文**，校验时对
  cookie 值做 SHA-256 后查唯一索引——DB 泄露不等于会话泄露。
- **Cookie**（`api/auth.py` 登录时签发）：

  | 属性 | 值 | 理由 |
  | --- | --- | --- |
  | 名称 | `kb_session` | |
  | `HttpOnly` | ✔ | JS 无法读取（缓解 XSS 后的会话窃取） |
  | `SameSite` | `Lax` | 阻断跨站 POST 携带；允许顶层 GET 导航 |
  | `Secure` | `KB_COOKIE_SECURE` | 生产 https 下置 true |
  | `Path` | `/` | 兼容 web_root 子路径部署 |
  | `max_age` | `session_ttl_days * 86400` | 与库内 `expires_at` 对齐 |

- **滑动续期**（`user_from_token`）：每次请求若距 `last_seen_at` 超过 60s
  （`_TOUCH_THROTTLE_S`，写放大节流）则刷新 `last_seen_at` 与 `expires_at`（+TTL）。
  活跃用户永不掉线，闲置 30 天（`KB_SESSION_TTL_DAYS`）过期。
- **失效路径**：登出（删记录 + 清 cookie）、过期、`is_active=False`、用户被删——
  四种都在 `user_from_token` 统一拦截为 401，无需显式清库。
- **自助改密的会话策略**（`services/auth.change_password`）：验证旧密码 → 复用
  `set_password` 重哈希 → **删除该用户除当前 cookie 对应 token 外的全部会话**
  （踢其他设备，当前设备无感续命）。

### 2.3 登录限速

`LoginRateLimiter`：内存 `dict[(ip, username) → deque[monotonic]]`，15 分钟窗口内
5 次失败即 `429 too_many_attempts`；成功登录 `reset`。

- 自助改密与登录**共享**同一计数器（同一 `(ip, username)` key），防止用改密接口绕过。
- **已知限制**：① 进程内存态，重启清零；② `ip` 取 `request.client.host`——部署在
  nginx 反代后所有请求的源 IP 都是代理，限速实际退化为全局维度（缓解：反代层配
  `limit_req`；根治需信任 `X-Forwarded-For`，单机场景未做）。

### 2.4 请求路径上的授权

```
HTTP → maintenance_guard（维护标志 + 写方法 → 503）
     → csrf_guard（写方法 + /api/* 必须带 X-KB-Client，否则 403）
     → 路由依赖：CurrentUser（cookie→token→user，401）
                AdminUser（再查 is_admin，403）
```

- **两级角色**：除 `/api/auth/login` 外所有 `/api/**` 都依赖 `CurrentUser`；用户管理、
  备份等挂 `AdminUser`（`deps.py`）。
- **CSRF 双防线**：`SameSite=Lax`（浏览器层）+ 写方法自定义头 `X-KB-Client`
  （跨站表单/简单请求无法附带自定义头，`main.py` `csrf_guard`）。二者独立生效。
- **维护模式**：`.kb.maintenance` 标志存在时冻结 `/api/` 全部写方法（503），
  备份导入接口自身豁免（`/api/admin/backup` 前缀），读不受影响。

## 3. 持久化：内容层（git 为真相源）

### 3.1 写路径（`EntryService.put`）

```
PathGuard 校验 → 体积校验(2MB) → etag 比对(409 冲突) →
临时文件 + fsync + os.replace 原子落盘 → git add/commit(pathspec) →
失败则回滚文件内容（旧字节写回 / 删除新建文件）
```

- **原子写**（`_atomic_write`）：`<name>.tmp-<pid>-<rand>` 写入 → `flush + os.fsync`
  → `os.replace`（POSIX 原子换名）。断电/崩溃只可能留下孤儿 tmp，不会撕裂正文。
- **乐观并发**：etag = HEAD 中该路径的 **blob sha**（`git rev-parse HEAD:<path>`）。
  客户端带 `base_etag` 提交，不匹配则 `409 conflict`，**响应体附带服务器端当前内容与
  新 etag**，由编辑器呈现冲突处置 UI。
- **git 提交失败回滚**：commit 异常时把文件恢复为旧字节（或删掉新建文件），
  保证文件系统与 HEAD 不漂移。

### 3.2 git 语义（`GitService`）

- **提交即历史**：消息格式 `create|update|delete: <rel>[ — 用户附言]`（附言经
  `_sanitize_message` 清洗换行）。无净变化时 `commit_paths` 返回 `None`（不产生空 commit）。
- **作者归属**：每次 commit 用 `-c user.name=<username> -c user.email=<username>@knowledge-base.local`
  注入操作者身份——多用户共用一个 repo，历史天然携带"谁改的"。
- **跨用户隔离**：commit 一律带 **pathspec（`--` + 路径列表，语义等价 `--only`）**，
  只提交本次涉及路径；A 用户的变更绝不会被串进 B 用户的 commit。
- **双层锁**：
  1. 进程内：全部写操作过 `asyncio.Lock` 串行（读路径不加锁）；
  2. 跨进程：启动时 `fcntl.flock(.kb.lock, LOCK_EX | LOCK_NB)` 独占——第二个实例
     直接拒绝启动（防两进程并写同一 repo 损坏对象库）。`GIT_OPTIONAL_LOCKS=0`
     关闭 index.lock 之外的可选锁文件，减少无谓争用。

### 3.3 路径治理（`security/pathguard.py`）

所有路径/用户名在触盘前过同一套规则：条目必须以 `.md` 结尾、目录名不得带 `.md`、
段名禁止空/`.`/`..`/隐藏文件、总长上限、用户名规则与路径段规则同源。
`resolve_user_path(root, rel, entry=True)` 在校验后拼接并限制在用户根内（防穿越）。

## 4. 持久化：元数据层与一致性

### 4.1 SQLite 配置

- `PRAGMA journal_mode=WAL`（读写并发）+ `PRAGMA foreign_keys=ON`（每个连接建立时经
  SQLAlchemy `connect` 事件下发）。
- `sessionmaker(expire_on_commit=False)`；`Database.session()` 上下文管理器
  commit/rollback/close 三态收口。
- **关键提交时机**：登录签发会话、创建用户均**在响应返回前 `db.commit()`**，
  杜绝客户端紧随其后的请求读不到新行而 401。
- 时间统一 naive UTC（`utcnow()`），API 输出经 `iso()` 补 UTC 时区标注。

### 4.2 双崩溃域

一次编辑 = 文件系统写 + git commit + （无 DB 参与）；一次登录 = 仅 DB。两层不做分布式
事务，靠 §3.1 的回滚与 etag 对账保证**内容层最终与 HEAD 一致**；DB 只承载可再生身份态
（会话丢了重新登录即可，永不是真相源）。

### 4.3 备份中的身份层

`kb backup` / 备份中心导出的 `.kbbackup.tgz` = `repo.bundle`（git 全量）+ `db.sqlite`
（**经 SQLite 备份 API 的一致性快照**，避开 WAL 直拷撕裂）+ `manifest.json`（版本、统计、
SHA-256 校验和）。导入时 `Database.replace_from()` 先对快照跑
`PRAGMA integrity_check`——**坏文件绝不落正式路径**；通过后 `engine.dispose()`、
删旧文件（含 `-wal`/`-shm`）、拷贝新库，engine 懒连接自动重连。

### 4.4 导入的原子性与安全备份

导入流程持 git 进程锁（冻结写）→ 自动生成 `auto-preimport` 安全备份（保留 `KB_BACKUP_KEEP`
份）→ bundle clone 到临时目录 → `repo_dir.rename` 原子换名（失败回滚旧目录）→
`reload_process_lock` → DB 换入 → staging 目录消费语义防竞态（token 一次性取走，
并发取消无法删除进行中的暂存）。

## 5. 配置项速查（env 前缀 `KB_`）

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `KB_DATA_DIR` | `var/data` | git 仓库根（内容真相源） |
| `KB_DB_PATH` | `var/kb.db` | SQLite 元数据库（repo 外） |
| `KB_STATIC_DIR` | —（不托管 SPA） | 前端构建产物目录 |
| `KB_ROOT_PATH` | ``（根路径） | web_root 前缀（如 `/kb`），严格校验格式；manifest 的 start_url/scope 随之动态改写 |
| `KB_SESSION_TTL_DAYS` | `30` | 会话有效期（滑动） |
| `KB_COOKIE_SECURE` | `false` | https 生产下置 `true` |
| `KB_MAX_ENTRY_BYTES` | `2 MiB` | 单条目上限 |
| `KB_MAX_BACKUP_BYTES` | `512 MiB` | 备份导入上传上限 |
| `KB_BACKUP_KEEP` | `10` | 导入前安全备份保留份数 |
| `KB_AUTO_BACKUP_INTERVAL_HOURS` | `24` | 定时自动备份（0 关闭） |
| `KB_AUTO_BACKUP_KEEP` | `10` | 定时备份保留份数 |

## 6. 信任模型与已知边界

- 定位：**局域网/家庭/小团队单实例**，用户间半互信；跨用户读写在路径层被硬性隔离
  （用户只能触达自己的 `users/<username>/` 子树），角色只有「普通/管理员」两级。
- 已缓解：口令枚举（时序对齐）、DB 泄露（仅存 token 哈希）、CSRF（Lax + 自定义头）、
  XSS 会话外泄（HttpOnly；渲染层 sanitize 白名单另见前端）、暴力破解（限速）、
  并发写损坏（双层锁 + pathspec commit + 原子写 + 失败回滚）。
- 已知边界（单机场景刻意不做）：登录限速内存态（重启清零）、反代后限速退化全局
  （见 §2.3）、口令无复杂度强度策略（仅长度 ≥8）、无 TOTP/2FA、无审计日志
  （git 历史即内容审计，身份事件未单独记录）。
