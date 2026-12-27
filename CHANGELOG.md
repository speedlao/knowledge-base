# 更新日志

## v1.0.0（2026-12-27）

Knowledge Base 1.0 正式版本。多用户 Markdown 知识库，git 为唯一事实源。

### 核心

- **条目与目录**：树形浏览/编辑/重命名/移动，原子写入，冲突检测（etag）与三向合并对话框
- **版本历史**：每条目全量 commit 历史、任意版本预览、行级 diff、一键恢复；「最近删除」追溯恢复误删条目
- **编辑器**：CodeMirror 6，smart Tab 缩进（tab=4 全空格）、自动保存、大纲 TOC
- **阅读**：shiki 高亮、任务列表、**内容缩放 A−/A+（60%–200%，跨端 em 体系）**，mobile 默认 90%
- **搜索**：全库即时检索
- **多用户与安全**：登录限流、会话管理（改密踢他端）、PathGuard 路径白名单、自助修改密码
- **备份体系**：`.kbbackup.tgz`（git bundle + sqlite + 校验和）导出/导入、服务端直恢复、
  定时自动备份（间隔/保留数可配）、两步导入 + 维护锁 + 失败自动回滚、`kb backup` CLI
- **PWA**：iPhone「添加到主屏幕」独立 App（局域网自签 HTTPS，一键 CA 分发）、禁双指误缩放
- **部署**：Docker Compose 单容器 + nginx TLS sidecar；`KB_ROOT_PATH` 支持 nginx 子路径代理

### 质量

- 后端 pytest 60 用例、ruff 严格；前端 vitest 21 用例、tsc + vite 严格构建
