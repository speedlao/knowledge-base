"""HistoryService：单 entry 历史、任意版本内容、diff、恢复。"""
from __future__ import annotations

from pathlib import Path

from ..config import Settings
from ..db import User
from ..errors import ApiError
from ..security.pathguard import resolve_user_path
from .entries import _atomic_write
from .git import GitService


class HistoryService:
    def __init__(self, settings: Settings, git: GitService):
        self.settings = settings
        self.git = git

    def _full(self, user: User, rel: str) -> str:
        return f"users/{user.username}/{rel}"

    def _resolve(self, user: User, rel: str) -> Path:
        return resolve_user_path(self.settings.users_root / user.username, rel, entry=True)

    async def history(self, user: User, rel: str, limit: int, offset: int) -> list[dict]:
        self._resolve(user, rel)
        commits = await self.git.log(self._full(user, rel), limit=min(limit, 100), offset=offset)
        return [vars(c) for c in commits]

    async def content_at(self, user: User, rel: str, sha: str) -> dict:
        self._resolve(user, rel)
        full = self._full(user, rel)
        commits = await self.git.log(full, limit=500)
        target = next((c for c in commits if c.sha.lower().startswith(sha.lower())), None)
        if target is None:
            raise ApiError(404, "version_not_found", "该版本不属于此 entry 的历史")
        content = await self.git.show(target.sha, full)
        if content is None:
            raise ApiError(404, "version_not_found", "该版本中不存在此文件")
        return {"sha": target.sha, "author": target.author, "date": target.date, "message": target.message, "content": content}

    async def diff(self, user: User, rel: str, sha_from: str, sha_to: str | None) -> dict:
        self._resolve(user, rel)
        full = self._full(user, rel)
        if not await self.git.sha_in_history(sha_from, full):
            raise ApiError(404, "version_not_found", "from 版本不在此 entry 历史中")
        if sha_to is not None and not await self.git.sha_in_history(sha_to, full):
            raise ApiError(404, "version_not_found", "to 版本不在此 entry 历史中")
        text = await self.git.diff(full, sha_from, sha_to)
        if text is None:
            raise ApiError(404, "version_not_found", "无法生成 diff")
        return {"diff": text}

    async def restore(self, user: User, rel: str, sha: str) -> dict:
        p = self._resolve(user, rel)
        full = self._full(user, rel)
        content = await self.git.show(sha, full)
        if content is None:
            raise ApiError(404, "version_not_found", "该版本不属于此 entry 的历史")
        p.parent.mkdir(parents=True, exist_ok=True)
        _atomic_write(p, content.encode("utf-8"))
        short = sha.lower()[:7]
        new_sha = await self.git.commit_paths(user.username, [full], f"restore: {rel} @{short}")
        return {"path": rel, "etag": await self.git.blob_sha(full), "commit_sha": new_sha}
