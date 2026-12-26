"""GitService：提交、author、pathspec 隔离、中文路径、版本读写。"""
from __future__ import annotations

from pathlib import Path

import pytest

from backend.services.git import GitService


@pytest.fixture
async def git(tmp_path: Path):
    g = GitService(tmp_path / "repo")
    g.acquire_process_lock()
    await g.ensure_repo()
    yield g
    g.release_process_lock()


def _write(git: GitService, rel: str, text: str) -> Path:
    p = git.repo / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8")
    return p


async def test_author_is_acting_user(git):
    _write(git, "users/alice/a.md", "hello")
    sha = await git.commit_paths("alice", ["users/alice/a.md"], "create: a.md")
    assert sha
    commits = await git.log("users/alice/a.md")
    assert commits[0].author == "alice"
    assert commits[0].message == "create: a.md"


async def test_no_change_returns_none(git):
    _write(git, "users/alice/a.md", "hello")
    await git.commit_paths("alice", ["users/alice/a.md"], "x")
    assert await git.commit_paths("alice", ["users/alice/a.md"], "x2") is None


async def test_pathspec_isolation_between_users(git):
    """bob 未提交的文件绝不能进入 alice 的 commit。"""
    _write(git, "users/bob/secret.md", "bob private")
    _write(git, "users/alice/a.md", "alice public")
    sha = await git.commit_paths("alice", ["users/alice/a.md"], "create: a.md")
    _, out, _ = await git._git("show", "--name-only", "--format=", sha)
    files = [line for line in out.splitlines() if line]
    assert files == ["users/alice/a.md"]
    # bob 的文件仍未跟踪
    assert "users/bob" in await git.status_porcelain("users/bob")


async def test_unicode_and_space_paths(git):
    rel = "users/u/项目/中文 文件.md"
    _write(git, rel, "第一行\n")
    sha1 = await git.commit_paths("u", [rel], "create")
    _write(git, rel, "第一行\n第二行新增\n")
    sha2 = await git.commit_paths("u", [rel], "update")
    assert sha1 and sha2
    assert await git.blob_sha(rel)
    assert await git.show(sha1, rel) == "第一行\n"
    assert await git.show(sha2, rel) == "第一行\n第二行新增\n"
    commits = await git.log(rel)
    assert [c.message for c in commits] == ["update", "create"]
    d = await git.diff(rel, sha1, sha2)
    assert "+第二行新增" in d


async def test_blob_sha_missing(git):
    assert await git.blob_sha("users/u/nope.md") is None


async def test_sha_in_history_isolation(git):
    rel = "users/u/a.md"
    _write(git, rel, "a")
    sha_a = await git.commit_paths("u", [rel], "a")
    rel2 = "users/u/b.md"
    _write(git, rel2, "b")
    sha_b = await git.commit_paths("u", [rel2], "b")
    assert await git.sha_in_history(sha_a, rel)
    assert not await git.sha_in_history(sha_b, rel)
    assert not await git.sha_in_history("zzzz", rel)
