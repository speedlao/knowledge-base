"""GitService：封装系统 git CLI + 全局写锁（doc/design.md §5.4）。

- 全部写操作（add/commit）持进程内 asyncio.Lock 串行；跨进程用 .kb.lock 的 flock 独占
- commit 使用 pathspec（--only）只提交本次涉及路径，不同用户的变更绝不串进同一 commit
- author = 操作用户
"""
from __future__ import annotations

import asyncio
import fcntl
import os
import re
import shutil
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path

_SHA_RE = re.compile(r"^[0-9a-fA-F]{4,40}$")
_LOG_SEP = "\x1f"


class GitError(RuntimeError):
    pass


@dataclass(frozen=True)
class Commit:
    sha: str
    author: str
    date: str
    message: str


class GitService:
    def __init__(self, repo_dir: Path):
        self.repo = repo_dir
        self._lock = asyncio.Lock()
        self._lock_fd: int | None = None
        self._env = {
            **os.environ,
            "GIT_OPTIONAL_LOCKS": "0",
            "GIT_TERMINAL_PROMPT": "0",
            "LC_ALL": "C.UTF-8",
            "LANG": "C.UTF-8",
        }

    # ── 底层 ────────────────────────────────────────────────
    async def _git(self, *args: str, check: bool = True, cwd: Path | None = None) -> tuple[int, str, str]:
        proc = await asyncio.create_subprocess_exec(
            "git",
            *args,
            cwd=str(cwd or self.repo),
            env=self._env,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        out, err = await proc.communicate()
        rc = proc.returncode or 0
        out_s = out.decode("utf-8", "replace")
        err_s = err.decode("utf-8", "replace")
        if check and rc != 0:
            raise GitError(f"git {' '.join(args)} 失败({rc}): {err_s.strip()}")
        return rc, out_s, err_s

    # ── 初始化 ──────────────────────────────────────────────
    def acquire_process_lock(self) -> None:
        """启动时持有 .kb.lock 的独占 flock；探测到多实例则拒绝启动。"""
        if self._lock_fd is not None:
            return
        self.repo.mkdir(parents=True, exist_ok=True)
        fd = os.open(self.repo / ".kb.lock", os.O_CREAT | os.O_RDWR)
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            os.close(fd)
            raise GitError("数据目录已被另一进程锁定：请确保仅运行单个服务实例") from None
        self._lock_fd = fd

    def release_process_lock(self) -> None:
        if self._lock_fd is not None:
            try:
                fcntl.flock(self._lock_fd, fcntl.LOCK_UN)
            finally:
                os.close(self._lock_fd)
                self._lock_fd = None

    def reload_process_lock(self) -> None:
        """repo 目录被整体换入后，.kb.lock 随旧目录移出，需对新文件重新 flock。"""
        self.release_process_lock()
        self.acquire_process_lock()

    # ── 备份支持（bundle / 排他窗口）─────────────────────────
    async def bundle_create(self, dest: Path) -> None:
        dest.parent.mkdir(parents=True, exist_ok=True)
        await self._git("bundle", "create", str(dest), "--all")

    async def bundle_verify(self, bundle: Path) -> bool:
        rc, _, _ = await self._git("bundle", "verify", str(bundle), check=False)
        return rc == 0

    async def bundle_heads(self, bundle: Path) -> list[str]:
        rc, out, _ = await self._git("bundle", "list-heads", str(bundle), check=False)
        return out.splitlines() if rc == 0 else []

    async def clone_bundle(self, bundle: Path, dest: Path) -> None:
        if dest.exists():
            shutil.rmtree(dest)
        dest.parent.mkdir(parents=True, exist_ok=True)
        proc = await asyncio.create_subprocess_exec(
            "git", "clone", "-q", str(bundle), str(dest),
            cwd=str(dest.parent), env=self._env,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
        )
        _, err = await proc.communicate()
        if proc.returncode != 0:
            raise GitError(f"bundle clone 失败: {err.decode('utf-8', 'replace').strip()}")
        await self._git("config", "core.quotepath", "false", cwd=dest)

    @asynccontextmanager
    async def exclusive(self, flag_path: Path):
        """全局排他窗口：暂停进程内写路径 + 落维护标志文件（跨进程可见，供中间件/CLI 判断）。"""
        async with self._lock:
            flag_path.parent.mkdir(parents=True, exist_ok=True)
            flag_path.write_text("restoring\n", encoding="utf-8")
            try:
                yield
            finally:
                flag_path.unlink(missing_ok=True)
    async def ensure_repo(self) -> None:
        if not (self.repo / ".git").exists():
            (self.repo / "users").mkdir(parents=True, exist_ok=True)
            (self.repo / ".gitattributes").write_text("*.md text eol=lf\n", encoding="utf-8")
            (self.repo / ".gitignore").write_text(".kb.lock\n", encoding="utf-8")
            await self._git("init", "-b", "main")
            await self._git("config", "core.quotepath", "false")
            await self._git("add", "-A")
        rc, _, _ = await self._git("rev-parse", "--verify", "-q", "HEAD", check=False)
        if rc != 0:
            await self._commit_as("kb", "init: knowledge base repo", allow_empty=True)

    # ── 写路径（全局串行）────────────────────────────────────
    async def _commit_as(self, username: str, message: str, *, allow_empty: bool = False) -> str:
        args = [
            "-c", f"user.name={username}",
            "-c", f"user.email={username}@knowledge-base.local",
            "commit", "-m", message,
        ]
        if allow_empty:
            args.append("--allow-empty")
        await self._git(*args)
        _, sha, _ = await self._git("rev-parse", "HEAD")
        return sha.strip()

    async def commit_paths(self, username: str, paths: list[str], message: str) -> str | None:
        """暂存并提交指定路径（repo 相对路径）。无变化时返回 None。"""
        if not paths:
            return None
        async with self._lock:
            rc, _, err = await self._git("add", "-A", "--", *paths, check=False)
            # 容忍"路径既不在文件系统也不在 index"（如删除从未提交过的空目录）；其余错误照常抛
            if rc != 0 and "did not match any files" not in err:
                raise GitError(f"git add 失败({rc}): {err.strip()}")
            _, status, _ = await self._git("status", "--porcelain", "--", *paths)
            if not status.strip():
                return None
            args = [
                "-c", f"user.name={username}",
                "-c", f"user.email={username}@knowledge-base.local",
                "commit", "-m", message, "--", *paths,
            ]
            await self._git(*args)
            _, sha, _ = await self._git("rev-parse", "HEAD")
            return sha.strip()

    # ── 读路径（不加锁）──────────────────────────────────────
    async def blob_sha(self, full_rel: str) -> str | None:
        """HEAD 中该路径的 blob sha；不存在返回 None。"""
        rc, out, _ = await self._git("rev-parse", "--verify", "-q", f"HEAD:{full_rel}", check=False)
        if rc == 0 and out.strip():
            return out.strip()
        return None

    async def last_commit(self, full_rel: str) -> Commit | None:
        commits = await self.log(full_rel, limit=1)
        return commits[0] if commits else None

    async def log(self, full_rel: str, *, limit: int = 50, offset: int = 0, follow: bool = True) -> list[Commit]:
        args = ["log", f"--format=%H{_LOG_SEP}%an{_LOG_SEP}%aI{_LOG_SEP}%s", f"--max-count={limit + offset}"]
        if follow:
            args.append("--follow")
        args += ["--", full_rel]
        _, out, _ = await self._git(*args, check=False)
        commits = []
        for line in out.splitlines():
            if not line.strip():
                continue
            parts = line.split(_LOG_SEP, 3)
            if len(parts) != 4:
                continue
            commits.append(Commit(*parts))
        return commits[offset:] if offset else commits

    async def log_deleted(self, prefix: str, *, limit: int = 50) -> list[tuple[Commit, str]]:
        """前缀下的删除记录（commit, 被删文件路径），按时间新→旧。"""
        rc, out, _ = await self._git(
            "log",
            f"--format=%H{_LOG_SEP}%an{_LOG_SEP}%aI{_LOG_SEP}%s",
            "--diff-filter=D",
            "--name-only",
            f"--max-count={limit * 3}",
            "--",
            prefix,
            check=False,
        )
        if rc != 0:
            return []
        results: list[tuple[Commit, str]] = []
        cur: Commit | None = None
        for line in out.splitlines():
            if not line.strip():
                continue
            parts = line.split(_LOG_SEP, 3)
            if len(parts) == 4:
                cur = Commit(*parts)
                continue
            if cur is not None and line.endswith(".md"):
                results.append((cur, line))
                if len(results) >= limit:
                    break
        return results

    async def sha_in_history(self, sha: str, full_rel: str) -> bool:
        if not _SHA_RE.match(sha):
            return False
        _, out, _ = await self._git("log", "--follow", "--format=%H", "--", full_rel, check=False)
        target = sha.lower()
        return any(s.lower().startswith(target) for s in out.split())

    async def show(self, sha: str, full_rel: str) -> str | None:
        """该 commit 时该路径的内容。要求 sha 属于该路径历史（路径隔离）。"""
        if not await self.sha_in_history(sha, full_rel):
            return None
        rc, out, _ = await self._git("show", f"{sha}:{full_rel}", check=False)
        if rc != 0:
            return None
        return out

    async def diff(self, full_rel: str, sha_from: str, sha_to: str | None) -> str | None:
        if not _SHA_RE.match(sha_from) or (sha_to is not None and not _SHA_RE.match(sha_to)):
            raise GitError("非法 commit sha")
        if sha_to is not None:
            args = ["diff", "--no-color", "-M", sha_from, sha_to, "--", full_rel]
        else:
            args = ["diff", "--no-color", "-M", sha_from, "--", full_rel]
        rc, out, _ = await self._git(*args, check=False)
        if rc != 0:
            return None
        return out

    async def status_porcelain(self, prefix: str) -> str:
        _, out, _ = await self._git("status", "--porcelain", "--", prefix)
        return out
