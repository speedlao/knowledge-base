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

> 完整的新服务器部署、数据迁移、升级回滚与运维手册见 [deploy/README.md](deploy/README.md)。

```bash
cd deploy
docker compose up --build -d
# 首次进入容器创建管理员：
docker compose exec kb kb create-user --username admin --admin
# 访问 http://<host>:8000（生产 https 时设 KB_COOKIE_SECURE=true）
```

数据持久化在命名卷 `kb-data`（`/var/lib/kb`：git repo + SQLite）。数据目录本身就是一个
标准 git repo，可直接 `git log / git diff` 审计与恢复。

### 子路径部署（nginx 代理后）

需要挂在域名下的子路径（如 `https://example.com/kb/`）时，给后端指定 web_root：

```yaml
# docker-compose.yml
environment:
  KB_ROOT_PATH: "/kb"     # 校验：/seg[/seg…]，拒绝 '..'、隐藏段、双斜杠
```

nginx **原样转发、不要剥离前缀**（`proxy_pass` 不带 URI 部分，后端自行剥离）：

```nginx
location /kb {
    proxy_pass http://127.0.0.1:8000;      # 无尾斜杠 = 保留 /kb 前缀
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    client_max_body_size 600m;              # 备份导入上传上限
}
```

机制：前端以相对路径构建（vite `base: './'`），后端在 index.html 注入
`<base href="/kb/">` 与 `window.__KB_BASE__`；前端路由 basename 与 `/api` 前缀
随之适配（不带前缀的 `/api/...` 亦仍可达，方便容器内探活）。
**限制**：子路径模式下 Service Worker 不注册（离线缓存清单为构建期根路径），
「添加到主屏幕」请走根路径部署。

### iPhone 安装为 App（PWA）

iOS 要求 **HTTPS** 站点才能以独立 web app 安装。本项目的 PWA 元信息（manifest、图标、
iOS meta）已齐备，证书与 TLS 终结交由**你自己的 nginx** 承担即可，参考配置：

```nginx
server {
    listen 443 ssl;
    server_name kb.example.com;
    ssl_certificate     /path/fullchain.pem;
    ssl_certificate_key /path/privkey.pem;
    client_max_body_size 600m;            # 备份导入上传上限
    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_http_version 1.1;           # 默认 1.0 无 keepalive
        proxy_read_timeout 300s;           # 备份导入等长请求，60s 默认会误报失败
    }
}
```

iPhone Safari 打开 `https://<你的域名>` → 分享 → **添加到主屏幕**，即以独立 App 运行
（无浏览器栏、可离线阅读）。桌面继续用 `http://<服务器IP或域名>:8000`。

## 备份与恢复

备份包 `*.kbbackup.tgz` = 全量内容快照（git bundle，含完整历史）+ 用户/会话数据库
（SQLite 一致性快照）+ manifest（版本、时间、统计、SHA-256 校验和）。

- **界面**：管理页（`/admin/users`）「备份与恢复」卡片。导入为两步：上传校验 → 预览确认；
  确认时系统先自动生成安全备份（`/var/lib/kb/backups/auto-preimport-*.tgz`，保留最近 10 份），
  恢复期间写操作冻结（503），任一步失败自动回滚。
- **定时自动备份**：服务内置周期任务，每 `KB_AUTO_BACKUP_INTERVAL_HOURS` 小时（默认 24）
  导出到 `/var/lib/kb/backups/auto-*.tgz`，按 `KB_AUTO_BACKUP_KEEP`（默认 10）轮转；
  设 0 关闭。与导入安全备份（`auto-preimport-*`）分开轮转、互不影响。
  管理页的备份中心可查看全部服务器备份（定时/恢复前/手动），支持下载、删除、
  立即备份，以及不经本地中转的直接恢复（同样走预览确认）。
- **命令行**（导出可在服务运行时执行；导入需先停止服务，或使用界面导入）：

```bash
docker compose exec kb kb backup export -o /var/lib/kb/backups
docker compose exec kb kb backup import /var/lib/kb/backups/<file>.kbbackup.tgz --yes
```

> ⚠️ 导入是**全量覆盖**：备份之后新增的内容、用户、会话都会被回掉，不可撤销。
> 恢复完成后所有用户需重新登录。

## 主要配置（env 前缀 `KB_`）

见 [backend/README.md](backend/README.md)。
