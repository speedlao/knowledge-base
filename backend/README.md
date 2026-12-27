# Knowledge Base — Backend

FastAPI + SQLite(元数据) + 单 git repo(内容) 的后端服务。

## 快速开始

```bash
uv sync

# 创建首个管理员
uv run kb create-user --username admin --admin

# 启动（默认 127.0.0.1:8000）
uv run kb serve

# 其他管理命令
uv run kb list-users
uv run kb set-password --username alice

# 测试 / 检查
uv run pytest
uv run ruff check src tests
```

## 配置（环境变量，前缀 `KB_`）

| 变量 | 默认 | 说明 |
|------|------|------|
| `KB_DATA_DIR` | `var/data` | 内容 git repo 根 |
| `KB_DB_PATH` | `var/kb.db` | SQLite（users/sessions） |
| `KB_STATIC_DIR` | —（不托管） | 前端构建产物目录，设置后托管 SPA |
| `KB_SESSION_TTL_DAYS` | 30 | 会话有效期（滑动） |
| `KB_COOKIE_SECURE` | false | 生产 https 置 true |
| `KB_MAX_ENTRY_BYTES` | 2097152 | 单 entry 上限 |
| `KB_MAX_TREE_NODES` / `KB_MAX_TREE_DEPTH` | 5000 / 12 | 树限制 |
| `KB_SEARCH_MAX_RESULTS` | 200 | 搜索上限 |
| `KB_MAX_BACKUP_BYTES` | 524288000 | 备份导入上传上限 |
| `KB_BACKUP_KEEP` | 10 | 导入前自动安全备份保留份数 |
| `KB_AUTO_BACKUP_INTERVAL_HOURS` | 24 | 定时自动备份间隔（小时），0 = 关闭 |
| `KB_AUTO_BACKUP_KEEP` | 10 | 定时自动备份保留份数 |

## 设计要点

- 内容真相源 = 文件系统 + git；SQLite 只存账号/会话
- 每次写操作 = 一个 `author=操作用户` 的原子 commit（pathspec 隔离不同用户）
- 所有写操作经全局锁串行；多实例启动会被 `.kb.lock` 拒绝
- 所有用户路径必经 `security/pathguard.py`
- API 契约见 [doc/design.md](../doc/design.md) §5.2；OpenAPI 文档：`/api/docs`
