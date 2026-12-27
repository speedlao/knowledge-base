# 全局备份导出/导入 — 技术设计（已实现）

## 备份包格式 `*.kbbackup.tgz`

| 成员 | 内容 |
|---|---|
| `manifest.json` | `format_version`、`exported_at`、`app_version`、`repo_head`、`counts{users,sessions,entries}`、`checksums`（SHA-256） |
| `repo.bundle` | git bundle —— 全部用户内容 + 完整历史（内容真相源） |
| `db.sqlite` | users/sessions 一致性快照（`sqlite3 backup` API，非热拷） |

选择 bundle 而非工作区 tar：git 官方打包格式、自带 `bundle verify` 校验、原子且含全历史，
与"内容真相 = 文件系统 + git"架构一致。

## API（admin only，统一错误体 + `X-KB-Client`）

| 端点 | 行为 |
|---|---|
| `GET /api/admin/backup` | 流式下载备份包（临时文件，响应后删除，服务器不留存） |
| `POST /api/admin/backup/import` | multipart 上传 → 仅校验+暂存（15 分钟）→ `{token, preview}` |
| `POST /api/admin/backup/import/{token}/confirm` | 执行全量覆盖恢复 |
| `DELETE /api/admin/backup/import/{token}` | 放弃暂存 |

## 导入编排（`services/backup.py`）

```
confirm → 全局排他（asyncio 锁 + maintenance 标志文件，跨进程 503 冻结写）
       → 自动安全备份 backups/auto-*.tgz（保留 KB_BACKUP_KEEP=10 份）
       → bundle clone 临时 repo（clone 即校验）
       → repo rename 原子换入（失败 rename 回滚）→ GitService.reload_process_lock()
       → Database.replace_from(db.sqlite)（先 integrity_check；失败 → repo 换回 + db 从安全备份恢复）
       → 清理暂存；成功返回 {restored, safety_backup}
```

校验链（stage 阶段全部通过才允许 confirm）：成员白名单（拒绝路径穿越/异类成员）→
manifest 版本兼容 → SHA-256 校验和 → `git bundle verify` → `PRAGMA integrity_check`。

## 并发与锁

- Web 导入：与写路径共享 `GitService` 的进程内 `asyncio.Lock`；维护标志文件
  （`<data_dir 同级>/.kb.maintenance`）使中间件对所有写 API 返回 503（跨进程可见）。
- CLI 导入：进入即抢 `.kb.lock` flock —— serve 运行中抢不到即拒绝（提示改用界面导入），
  从根上避免 CLI 与在线写的竞争。CLI 导出只读，服务运行中可用。

## 恢复语义（1.0 边界）

- 全量覆盖：repo + DB 整体替换；sessions 一并恢复 → 前端恢复成功后清缓存跳登录。
- 1.1 候选：单用户/选择性恢复、合并式导入、服务器端备份列表管理、定时自动备份。

## 配置

`KB_MAX_BACKUP_BYTES`（默认 512 MiB）、`KB_BACKUP_KEEP`（默认 10）。

## 测试

`backend/tests/test_backup.py`：导出结构、roundtrip 全量一致、恶意包三连拒（穿越成员/
版本过新/校验和不匹配）、暂存取消、维护冻结、**db 换入失败自动回滚**（金标准用例）。
