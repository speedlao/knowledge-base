# 更新日志

## v1.1.0（2026-12-28）

- **新增｜条目分享**：任意登录用户可将条目以**文件复制**语义分享给其他用户
  （独立副本、零映射）；接收者不存在/停用统一拒绝，禁止分享给自己；
  重名自动 `(N)` 去重；分享对象历史表自动补全，加速后续分享
- **新增｜收件箱**：树首层系统目录（物理 `.kb-inbox` + 虚拟「收件箱」映射），
  按发件人账户分层；只收不发——禁自建/移入/改名互移，可编辑、移出、删除；
  搜索/最近删除/历史全覆盖，git 分享 commit `author=分享者` 保留来源追溯
- **新增｜新用户欢迎条目**：建号自带《Markdown Quick Start》（admin API 与 CLI 双入口）
- **修复｜分享相关两处深层缺陷**：`git add` 对未提交空目录 pathspec 报 128（历史遗留，
  任何空目录删除均可触发）改为容忍；`git log --follow` 会把 100% 相同的复制追认到源
  文件、向接收方泄露分享者完整私有历史——收件箱路径禁用 follow
- **修复｜子路由点击树条目错挂 query**（`/deleted?path=` 等）：openEntry 钉回 home 路由
- **体验｜目录树与重命名对话框隐藏条目 `.md` 后缀**
- **文档**：新增《用户鉴权与持久化技术细节》与 v1.1 设计稿

## v1.0.1（2026-12-27）

- **修复｜备份导入 500「存储操作失败」**：confirm 与并发取消的竞态——改为 token
  一次性消费语义，取消无法中断进行中的导入；重复/已取消返回明确 404
- **修复｜子路径部署（KB_ROOT_PATH）iOS 主屏启动白屏**：manifest 的
  `start_url`/`scope` 由后端按 web_root 动态改写
- **新增｜阅读渲染 raw HTML**：`<br>`、`<details>` 等经 rehype-raw 解析 +
  sanitize 白名单过滤（script/事件属性/危险协议仍剔除）
- **构建｜基础镜像镜像站化**：`NODE_IMAGE`/`PYTHON_IMAGE` build args，
  默认走 daocloud（docker.io 不可达环境可构建）
- **部署｜TLS sidecar 移除**：HTTPS/证书归外部 nginx；参考配置进 README
- **文档**：新增 deploy/README.md 部署手册；CLI 命令与实现对齐；开源化占位符清理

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
