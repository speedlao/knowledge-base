"""PathGuard：所有用户输入路径的唯一出入口（安全核心，独立单测）。

规则（doc/design.md §4.2 / §5.5）：
- 仅用户空间相对路径；禁止绝对路径、`..`、NUL、控制字符、`\\`、`:`、`*?\"<>|`
- 禁止任何以 `.` 开头的段（含 `.git`）；段不得以空白/`.` 结尾
- 字符白名单：Unicode 字母/数字/组合标记 + `-_.` 空格；NFC 规范化
- 段长 ≤ 200 字符（且 ≤ 240 字节）、全路径 ≤ 500 字节
- entry 必须以 .md 结尾
- 解析链路上任何已存在的符号链接一律拒绝（防逃逸）
"""
from __future__ import annotations

import unicodedata
from pathlib import Path

from ..errors import ApiError

USERNAME_RE_CHARS = set("abcdefghijklmnopqrstuvwxyz0123456789-_")
MAX_SEGMENT = 200
MAX_SEGMENT_BYTES = 240
MAX_PATH_BYTES = 500
ENTRY_SUFFIX = ".md"

# ── 收件箱（v1.1 分享）：物理 .kb-inbox（隐藏段 → 用户输入永远构造不出，树/搜索默认跳过），
# 虚拟「收件箱」由 tree 注入与条目端点映射产生。设计见 doc/design-v1.1.md ──
INBOX_VIRTUAL = "收件箱"
INBOX_PHYSICAL = ".kb-inbox"


def inbox_map_read(rel: str) -> str:
    """虚拟 → 物理前缀替换；非收件箱路径原样返回。仅在校验后由系统内部调用。"""
    if rel == INBOX_VIRTUAL:
        return INBOX_PHYSICAL
    if rel.startswith(INBOX_VIRTUAL + "/"):
        return INBOX_PHYSICAL + rel[len(INBOX_VIRTUAL):]
    return rel


def inbox_is_inbox(rel: str) -> bool:
    """（虚拟口径的）rel 是否指向收件箱内。"""
    mapped = inbox_map_read(rel)
    return mapped == INBOX_PHYSICAL or mapped.startswith(INBOX_PHYSICAL + "/")


def inbox_map_display(rel: str) -> str:
    """物理 → 虚拟：对外展示路径（git/搜索输出），不泄露物理目录名。"""
    if rel == INBOX_PHYSICAL:
        return INBOX_VIRTUAL
    if rel.startswith(INBOX_PHYSICAL + "/"):
        return INBOX_VIRTUAL + rel[len(INBOX_PHYSICAL):]
    return rel
# 括号：对齐 OS 式"副本 (2)"命名（分享去重）；进程调用为 argv 列表，无 shell 注入面
_ALLOWED_EXTRA = set("-_. ()")
_FORBIDDEN = set("\\:*?\"<>|/\x00")
_ALLOWED_MARKS = {"Mn", "Mc"}  # 组合字符（重音/天城体等）


class PathError(ApiError):
    def __init__(self, reason: str):
        super().__init__(422, "invalid_path", f"非法路径：{reason}")
        self.reason = reason


def validate_username(name: str) -> str:
    if (
        not isinstance(name, str)
        or not (2 <= len(name) <= 32)
        or any(ch not in USERNAME_RE_CHARS for ch in name)
    ):
        raise ApiError(
            422, "invalid_username", "用户名仅允许小写字母、数字、'-'、'_'，长度 2–32"
        )
    return name


def _valid_segment(seg: str) -> str | None:
    """合法返回 None，否则返回拒绝原因。"""
    if not seg:
        return "空路径段"
    if seg in (".", ".."):
        return f"禁止的段名 {seg!r}"
    if seg.startswith((".", " ")):
        return "段名不能以 '.' 或空格开头"
    if seg.endswith((".", " ")):
        return "段名不能以 '.' 或空格结尾"
    if len(seg) > MAX_SEGMENT:
        return "段名过长"
    if len(seg.encode("utf-8")) > MAX_SEGMENT_BYTES:
        return "段名字节过长"
    for ch in seg:
        if ch in _FORBIDDEN:
            return f"禁止字符 {ch!r}"
        if ch in _ALLOWED_EXTRA:
            continue
        if ch.isalnum():
            continue
        if unicodedata.category(ch) in _ALLOWED_MARKS:
            continue
        return f"非法字符 {ch!r}"
    return None


def split_relpath(rel: str) -> list[str]:
    """校验并拆分用户空间相对路径为安全段列表。"""
    if not isinstance(rel, str) or not rel:
        raise PathError("空路径")
    rel = unicodedata.normalize("NFC", rel)
    if rel.startswith("/") or "\\" in rel:
        raise PathError("禁止绝对路径或反斜杠")
    segs = rel.split("/")
    for seg in segs:
        reason = _valid_segment(seg)
        if reason:
            raise PathError(reason)
    if len("/".join(segs).encode("utf-8")) > MAX_PATH_BYTES:
        raise PathError("全路径过长")
    return segs


def validate_entry_path(rel: str) -> list[str]:
    segs = split_relpath(rel)
    if not segs[-1].lower().endswith(ENTRY_SUFFIX):
        raise PathError("条目必须以 .md 结尾")
    return segs


def is_entry_path(rel: str) -> bool:
    return unicodedata.normalize("NFC", rel).lower().endswith(ENTRY_SUFFIX)


def resolve_user_path(user_root: Path, rel: str, *, entry: bool | None = None) -> Path:
    """把用户空间相对路径解析为 user_root 下的安全绝对路径。

    entry=True 强制 .md；False 禁止 .md 结尾（目录）；None 不限定（move 等场景自行判断）。
    """
    segs = split_relpath(rel)
    if entry is True:
        validate_entry_path(rel)
    elif entry is False and segs[-1].lower().endswith(ENTRY_SUFFIX):
        raise PathError("目录路径不应以 .md 结尾")

    p = user_root
    for seg in segs:
        p = p / seg
        if p.is_symlink():
            raise PathError("禁止符号链接")
    root = user_root.resolve()
    resolved = p.resolve()
    if resolved != root and root not in resolved.parents:
        raise PathError("路径越界")
    return resolved
