"""HistoryService：单 entry 历史、任意版本内容、diff、恢复。"""
from __future__ import annotations

from pathlib import Path

from ..config import Settings
from ..db import User
from ..errors import ApiError
from ..security.pathguard import INBOX_PHYSICAL, inbox_map_display, inbox_map_read, resolve_user_path
from .entries import _atomic_write
from .git import GitService


class HistoryService:
    def __init__(self, settings: Settings, git: GitService):
        self.settings = settings
        self.git = git

    def _full(self, user: User, rel: str) -> str:
        return f"users/{user.username}/{inbox_map_read(rel)}"

    @staticmethod
    def _follow_ok(full: str) -> bool:
        """收件箱副本禁用 --follow：git 会把与源文件 100% 相同的复制追认到源路径，
        从而向接收方泄露分享者私有历史（design-v1.1：追溯只到分享 commit 本身）。"""
        return f"/{INBOX_PHYSICAL}/" not in full

    def _resolve(self, user: User, rel: str) -> Path:
        return resolve_user_path(self.settings.users_root / user.username, rel, entry=True)

    async def history(self, user: User, rel: str, limit: int, offset: int) -> list[dict]:
        self._resolve(user, rel)
        full = self._full(user, rel)
        commits = await self.git.log(full, limit=min(limit, 100), offset=offset, follow=self._follow_ok(full))
        return [vars(c) for c in commits]

    async def content_at(self, user: User, rel: str, sha: str) -> dict:
        self._resolve(user, rel)
        full = self._full(user, rel)
        commits = await self.git.log(full, limit=500)
        target = next((c for c in commits if c.sha.lower().startswith(sha.lower())), None)
        if target is None:
            raise ApiError(404, "version_not_found", "该版本不属于此条目的历史")
        content = await self.git.show(target.sha, full)
        if content is None:
            raise ApiError(404, "version_not_found", "该版本中不存在此文件")
        return {"sha": target.sha, "author": target.author, "date": target.date, "message": target.message, "content": content}

    async def diff(self, user: User, rel: str, sha_from: str, sha_to: str | None) -> dict:
        self._resolve(user, rel)
        full = self._full(user, rel)
        if not await self.git.sha_in_history(sha_from, full):
            raise ApiError(404, "version_not_found", "from 版本不在此条目历史中")
        if sha_to is not None and not await self.git.sha_in_history(sha_to, full):
            raise ApiError(404, "version_not_found", "to 版本不在此条目历史中")
        text = await self.git.diff(full, sha_from, sha_to)
        if text is None:
            raise ApiError(404, "version_not_found", "无法生成 diff")
        return {"diff": text}

    async def restore(self, user: User, rel: str, sha: str) -> dict:
        p = self._resolve(user, rel)
        full = self._full(user, rel)
        content = await self.git.show(sha, full)
        if content is None:
            raise ApiError(404, "version_not_found", "该版本不属于此条目的历史")
        p.parent.mkdir(parents=True, exist_ok=True)
        _atomic_write(p, content.encode("utf-8"))
        short = sha.lower()[:7]
        new_sha = await self.git.commit_paths(user.username, [full], f"restore: {rel} @{short}")
        return {"path": rel, "etag": await self.git.blob_sha(full), "commit_sha": new_sha}

    async def recently_deleted(self, user: User, *, limit: int = 30) -> list[dict]:
        """当前用户的删除记录：每路径取最近一次，已在 HEAD 的（已恢复）剔除。"""
        prefix = f"users/{user.username}"
        items: list[dict] = []
        seen: set[str] = set()
        for commit, full in await self.git.log_deleted(prefix, limit=limit * 3):
            rel = inbox_map_display(full[len(prefix) + 1:])
            if rel in seen:
                continue
            seen.add(rel)
            if await self.git.blob_sha(full) is not None:
                continue  # 已恢复过
            items.append({"path": rel, "deleted_at": commit.date, "deleted_by": commit.author})
            if len(items) >= limit:
                break
        return items

    async def restore_latest(self, user: User, rel: str) -> dict:
        """按路径恢复最近一个可读取的版本（自动跳过删除 commit）。"""
        p = self._resolve(user, rel)
        full = self._full(user, rel)
        commits = await self.git.log(full, limit=50)
        for c in commits:
            content = await self.git.show(c.sha, full)
            if content is None:
                continue
            p.parent.mkdir(parents=True, exist_ok=True)
            _atomic_write(p, content.encode("utf-8"))
            new_sha = await self.git.commit_paths(user.username, [full], f"restore: {rel} @{c.sha.lower()[:7]}")
            return {"path": rel, "restored_sha": c.sha, "etag": await self.git.blob_sha(full), "commit_sha": new_sha}
        raise ApiError(404, "version_not_found", "未找到可恢复的历史版本")
