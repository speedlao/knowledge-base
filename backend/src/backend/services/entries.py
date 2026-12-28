"""EntryService：entry / 目录的读写编排（校验 → 原子写 → git commit，失败回滚）。"""
from __future__ import annotations

import logging
import os
import random
import shutil
from datetime import UTC, datetime
from pathlib import Path

from ..config import Settings
from ..db import User
from ..errors import ApiError
from ..security.pathguard import inbox_is_inbox, inbox_map_read, is_entry_path, resolve_user_path
from .git import GitService

log = logging.getLogger("kb.entries")


def _atomic_write(p: Path, data: bytes) -> None:
    tmp = p.with_name(f"{p.name}.tmp-{os.getpid()}-{random.randint(1 << 30, 1 << 40)}")
    try:
        with tmp.open("wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, p)
    finally:
        tmp.unlink(missing_ok=True)


def _iso(p: Path) -> str:
    return datetime.fromtimestamp(p.stat().st_mtime, UTC).isoformat()


def _sanitize_message(message: str | None) -> str:
    if not message:
        return ""
    return " ".join(message.split())[:200]


class EntryService:
    def __init__(self, settings: Settings, git: GitService):
        self.settings = settings
        self.git = git

    # ── helpers ─────────────────────────────────────────────
    def _root(self, user: User) -> Path:
        return self.settings.users_root / user.username

    def _full(self, user: User, rel: str) -> str:
        return f"users/{user.username}/{rel}"

    def _resolve(self, user: User, rel: str, *, entry: bool | None, forbid_inbox: bool = False) -> tuple[Path, str]:
        """虚拟世界校验（PathGuard 全量）→ 映射物理落点。返回 (Path, 物理 rel)。

        forbid_inbox=True 时目标落进收件箱 → 403：只收不发、不许自建/移入（design-v1.1 §4）。
        映射仅替换首段为系统常量，安全边界由前一步虚拟校验保证。"""
        if forbid_inbox and inbox_is_inbox(rel):
            raise ApiError(403, "system_dir_readonly", "收件箱仅接收分享条目，不允许自行创建或移入")
        p = resolve_user_path(self._root(user), rel, entry=entry)
        mapped = inbox_map_read(rel)
        if mapped != rel:
            p = self._root(user) / mapped
        return p, mapped

    async def _warn_if_dirty(self, user: User) -> None:
        """检测崩溃残留（未提交变更）。1.0 策略：告警日志而不拒绝，避免脏状态永久阻塞保存。"""
        status = await self.git.status_porcelain(f"users/{user.username}")
        for line in status.splitlines():
            if line.strip():
                log.warning("数据目录存在未提交变更（可能来自异常中断）: %s", line.strip())
                break

    # ── entry ───────────────────────────────────────────────
    async def read(self, user: User, rel: str) -> dict:
        p, mapped = self._resolve(user, rel, entry=True)
        if not p.exists():
            raise ApiError(404, "not_found", "条目不存在")
        if not p.is_file():
            raise ApiError(422, "invalid_path", "路径不是条目")
        content = p.read_bytes().decode("utf-8", errors="replace")
        full = self._full(user, mapped)
        commits = await self.git.log(full, limit=1, follow=False)
        return {
            "path": rel,
            "content": content,
            "etag": await self.git.blob_sha(full),
            "size": p.stat().st_size,
            "mtime": _iso(p),
            "last_commit": vars(commits[0]) if commits else None,
        }

    async def put(self, user: User, rel: str, content: str, message: str | None, base_etag: str | None) -> tuple[int, dict]:
        p, mapped = self._resolve(user, rel, entry=True)
        # 收件箱：禁止"新建"（副本编辑允许——design-v1.1 §4），存在性判定后再裁决
        if inbox_is_inbox(rel) and not p.is_file():
            raise ApiError(403, "system_dir_readonly", "收件箱仅接收分享条目，不允许自行创建")
        try:
            data = content.encode("utf-8")
        except UnicodeEncodeError:
            raise ApiError(422, "invalid_content", "内容不是合法文本") from None
        if len(data) > self.settings.max_entry_bytes:
            raise ApiError(413, "too_large", f"条目超过 {self.settings.max_entry_bytes} 字节上限")

        await self._warn_if_dirty(user)
        full = self._full(user, mapped)
        current = await self.git.blob_sha(full)

        if base_etag is not None and current != base_etag:
            server_content = p.read_bytes().decode("utf-8", errors="replace") if p.is_file() else None
            raise ApiError(409, "conflict", "条目已被其他端修改", details={"content": server_content, "etag": current})

        created = current is None and not p.exists()
        old_bytes = p.read_bytes() if p.is_file() else None

        p.parent.mkdir(parents=True, exist_ok=True)
        _atomic_write(p, data)
        msg = f"{'create' if created else 'update'}: {rel}"
        extra = _sanitize_message(message)
        if extra:
            msg += f" — {extra}"
        try:
            sha = await self.git.commit_paths(user.username, [full], msg)
        except Exception:
            # 回滚文件内容
            if old_bytes is not None:
                _atomic_write(p, old_bytes)
            else:
                p.unlink(missing_ok=True)
            raise
        return (201 if created else 200), {
            "path": rel,
            "etag": current if sha is None else await self.git.blob_sha(full),
            "commit_sha": sha,
            "mtime": _iso(p),
        }

    async def delete(self, user: User, rel: str) -> dict:
        p, mapped = self._resolve(user, rel, entry=True)
        if not p.is_file():
            raise ApiError(404, "not_found", "条目不存在")
        await self._warn_if_dirty(user)
        p.unlink()
        sha = await self.git.commit_paths(user.username, [self._full(user, mapped)], f"delete: {rel}")
        return {"path": rel, "commit_sha": sha}

    async def move(self, user: User, src: str, dst: str) -> dict:
        if is_entry_path(src) != is_entry_path(dst):
            raise ApiError(422, "move_kind_mismatch", "只能在同类（条目/目录）之间移动")
        # 源允许在收件箱（副本归用户处置）；目标绝不允许 → 覆盖"移入"与"收件箱内互移/改名"
        src_p, src_mapped = self._resolve(user, src, entry=None)
        dst_p, dst_mapped = self._resolve(user, dst, entry=None, forbid_inbox=True)
        if not src_p.exists():
            raise ApiError(404, "not_found", "源不存在")
        if dst_p.exists():
            raise ApiError(409, "exists", "目标已存在")
        if dst_p == src_p or src_p in dst_p.parents:
            raise ApiError(422, "move_into_self", "不能移动到自身内部")
        await self._warn_if_dirty(user)
        dst_p.parent.mkdir(parents=True, exist_ok=True)
        os.rename(src_p, dst_p)
        try:
            sha = await self.git.commit_paths(
                user.username,
                [self._full(user, src_mapped), self._full(user, dst_mapped)],
                f"move: {src} -> {dst}",
            )
        except Exception:
            if dst_p.exists():
                os.rename(dst_p, src_p)  # 尽力回滚
            raise
        return {"from": src, "to": dst, "commit_sha": sha}

    # ── folders ─────────────────────────────────────────────
    async def create_folder(self, user: User, rel: str) -> dict:
        p, mapped = self._resolve(user, rel, entry=False, forbid_inbox=True)
        if p.exists():
            raise ApiError(409, "exists", "目录已存在")
        await self._warn_if_dirty(user)
        p.mkdir(parents=True, exist_ok=True)
        # git 不跟踪空目录：落一个 .keep（服务器生成，不经 PathGuard）
        (p / ".keep").write_bytes(b"")
        sha = await self.git.commit_paths(user.username, [self._full(user, mapped)], f"create: {rel}/")
        return {"path": rel, "commit_sha": sha}

    async def delete_folder(self, user: User, rel: str, recursive: bool) -> dict:
        p, mapped = self._resolve(user, rel, entry=False)
        if not p.is_dir():
            raise ApiError(404, "not_found", "目录不存在")
        if not recursive:
            for e in p.iterdir():
                if e.name != ".keep":
                    raise ApiError(409, "not_empty", "目录非空，需 recursive=true")
        await self._warn_if_dirty(user)
        shutil.rmtree(p)
        sha = await self.git.commit_paths(user.username, [self._full(user, mapped)], f"delete: {rel}/")
        return {"path": rel, "commit_sha": sha}
