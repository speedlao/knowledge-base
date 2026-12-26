# Knowledge Base

多用户 Markdown 知识库 / 笔记系统。

- 一切内容皆为 **entry** = 一个 `.md` 文件，存储于文件系统，以 **git** 做版本管理
- 数据目录第一层为用户，第二层起用户自维护目录
- 每个用户仅见自己的空间（admin 只管理账号）；每次保存自动生成一个 commit
- Web 前端（React + PWA），一套代码覆盖 desktop / mobile
- entry 两种形态：**view**（Markdown 渲染）/ **edit**（CodeMirror 纯文本编辑）

## 文档

- [doc/plan.md](doc/plan.md) —— 原始需求
- [doc/design.md](doc/design.md) —— 1.0 设计（架构、API 契约、存储、UI、里程碑）

## 结构

```
.
├── backend/      # FastAPI + SQLite + git（uv 管理，Python 3.13）
├── frontend/     # React 19 + TS + Vite + Tailwind（pnpm）
├── deploy/       # Dockerfile + docker-compose.yml
└── doc/
```

## 本地开发

```bash
# 后端（首次需安装 uv：https://docs.astral.sh/uv/）
cd backend
uv sync
uv run kb create-user --username admin --admin   # 创建首个管理员
uv run kb serve                                   # http://127.0.0.1:8000

# 前端（另开终端；/api 代理到 8000）
cd frontend
pnpm install
pnpm dev                # http://127.0.0.1:5173

# 测试
cd backend  && uv run pytest
cd frontend && pnpm test
```

## 部署

```bash
cd deploy
docker compose up --build -d
# 首次进入容器创建管理员：
docker compose exec kb kb create-user --username admin --admin
# 访问 http://<host>:8000（生产 https 时设 KB_COOKIE_SECURE=true）
```

数据持久化在命名卷 `kb-data`（`/var/lib/kb`：git repo + SQLite）。数据目录本身就是一个
标准 git repo，可直接 `git log / git diff` 审计与恢复。

## 主要配置（env 前缀 `KB_`）

见 [backend/README.md](backend/README.md)。
