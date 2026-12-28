"""PathGuard 全量边界用例。"""
from __future__ import annotations

import os
from pathlib import Path

import pytest

from backend.errors import ApiError
from backend.security.pathguard import (
    PathError,
    resolve_user_path,
    split_relpath,
    validate_entry_path,
    validate_username,
)


def _reject(rel: str) -> None:
    with pytest.raises(PathError):
        split_relpath(rel)


def test_valid_simple():
    assert split_relpath("notes/a.md") == ["notes", "a.md"]


def test_valid_unicode_and_space():
    assert split_relpath("项目/方案 A.md") == ["项目", "方案 A.md"]


def test_nfc_normalization():
    segs = split_relpath("café.md")
    assert segs == ["café.md"]  # 组合形式被 NFC 合成为预组合


def test_rejects():
    for bad in [
        "../etc/passwd",
        "a/../../x",
        "/abs/path",
        "a\\b.md",
        "a//b",
        ".hidden",
        ".git/config",
        "a/.keep",

        "a:b.md",
        "a\x00b",
        "a\nb",
        "a*",
        "a?",
        'a"b',
        "a<b",
        "a.md ",  # 尾随空格
        "a.md.",  # 尾随点
        " a.md",  # 前导空格
        "x" * 300,
        "",
    ]:
        _reject(bad)


def test_entry_requires_md():
    assert validate_entry_path("a/b.md") == ["a", "b.md"]
    with pytest.raises(PathError):
        validate_entry_path("a/b.txt")
    assert validate_entry_path("a/B.MD")  # 大小写不敏感


def test_username():
    assert validate_username("john_doe-1") == "john_doe-1"
    for bad in ["Jo", "a b", "../x", "a" * 33, "a", "用户", ""]:
        with pytest.raises(ApiError):
            validate_username(bad)


def test_resolve_basic(tmp_path: Path):
    root = tmp_path / "user"
    root.mkdir()
    p = resolve_user_path(root, "dir/sub/x.md", entry=True)
    assert p == (root / "dir" / "sub" / "x.md").resolve()


def test_resolve_rejects_symlink_dir(tmp_path: Path):
    root = tmp_path / "user"
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "secret.txt").write_text("s")
    root.mkdir()
    os.symlink(outside, root / "evil")
    with pytest.raises(PathError):
        resolve_user_path(root, "evil/secret.txt", entry=False)


def test_resolve_rejects_symlink_file(tmp_path: Path):
    root = tmp_path / "user"
    root.mkdir()
    secret = tmp_path / "secret.md"
    secret.write_text("x")
    os.symlink(secret, root / "link.md")
    with pytest.raises(PathError):
        resolve_user_path(root, "link.md", entry=True)


def test_resolve_rejects_deep_escape(tmp_path: Path):
    root = tmp_path / "user"
    root.mkdir()
    with pytest.raises((PathError, ApiError)):
        resolve_user_path(root, "a/../../../etc/passwd", entry=None)


def test_parentheses_allowed_in_segment():
    # 分享去重名「x (2).md」必须可读写（v1.1.1 回归）
    assert validate_entry_path("a/纪要 (2).md")
    assert validate_entry_path("纪要 (2).md")
