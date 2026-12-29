"""目录树构建：仅目录与 .md 文件，跳过隐藏项与符号链接，带节点/深度上限。"""
from __future__ import annotations

import os
from datetime import UTC, datetime
from pathlib import Path

from ..config import Settings
from ..errors import ApiError
from ..security.pathguard import INBOX_PHYSICAL, INBOX_VIRTUAL


def build_tree(settings: Settings, user_root: Path, unread: set[str] | None = None) -> list[dict]:
    counter = [0]

    def _count() -> None:
        counter[0] += 1
        if counter[0] > settings.max_tree_nodes:
            raise ApiError(413, "tree_too_large", f"节点数超过上限 {settings.max_tree_nodes}")

    def _join(rel: str, name: str) -> str:
        return f"{rel}/{name}" if rel else name

    def walk(dirpath: Path, rel: str, depth: int) -> list[dict]:
        if depth > settings.max_tree_depth:
            raise ApiError(413, "tree_too_deep", f"目录深度超过上限 {settings.max_tree_depth}")
        dirs: list[os.DirEntry] = []
        files: list[os.DirEntry] = []
        with os.scandir(dirpath) as it:
            for e in it:
                if e.name.startswith("."):
                    continue
                if e.is_dir(follow_symlinks=False):
                    dirs.append(e)
                elif e.is_file(follow_symlinks=False) and e.name.lower().endswith(".md"):
                    files.append(e)
        dirs.sort(key=lambda e: e.name.casefold())
        files.sort(key=lambda e: e.name.casefold())
        nodes: list[dict] = []
        for e in dirs:
            _count()
            child_rel = _join(rel, e.name)
            nodes.append(
                {"name": e.name, "path": child_rel, "type": "dir", "children": walk(Path(e.path), child_rel, depth + 1)}
            )
        for e in files:
            _count()
            st = e.stat(follow_symlinks=False)
            nodes.append(
                {
                    "name": e.name,
                    "path": _join(rel, e.name),
                    "type": "entry",
                    "size": st.st_size,
                    "mtime": datetime.fromtimestamp(st.st_mtime, UTC).isoformat(),
                }
            )
        return nodes

    nodes = walk(user_root, "", 1)
    # v1.1 收件箱：物理 .kb-inbox 存在且非空才注入虚拟首层节点（置顶，system 标记驱动前端裁剪）
    inbox = user_root / INBOX_PHYSICAL
    if inbox.is_dir():
        children = walk(inbox, INBOX_VIRTUAL, 2)
        if children:
            node: dict = {"name": INBOX_VIRTUAL, "path": INBOX_VIRTUAL, "type": "dir", "system": "inbox", "children": children}
            if unread:
                count = _annotate_unread(children, unread)
                if count:
                    node["unread"] = count
            nodes.append(node)  # 系统收件箱恒置本层末位
    return nodes


def _annotate_unread(nodes: list[dict], unread: set[str]) -> int:
    """收件箱子树未读标注：条目 unread=True，目录 unread=子树计数。返回本层合计。"""
    total = 0
    for node in nodes:
        if node["type"] == "dir":
            count = _annotate_unread(node["children"], unread)
            if count:
                node["unread"] = count
            total += count
        elif node["path"] in unread:
            node["unread"] = True
            total += 1
    return total
