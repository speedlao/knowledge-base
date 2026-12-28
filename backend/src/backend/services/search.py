"""SearchService：文件名 + 内容子串匹配（大小写不敏感，1.0 无打分排序）。"""
from __future__ import annotations

import os
from pathlib import Path

from ..config import Settings
from ..errors import ApiError
from ..security.pathguard import INBOX_PHYSICAL, inbox_map_display


def search(settings: Settings, user_root: Path, q: str, limit: int) -> dict:
    q = q.strip()
    if not q:
        raise ApiError(422, "empty_query", "搜索词不能为空")
    limit = min(max(limit, 1), settings.search_max_results)
    qn = q.casefold()
    matches: list[dict] = []
    scanned = 0
    truncated = False

    def _walk_roots():  # v1.1：收件箱内容可搜（结果虚拟路径展示）
        yield from os.walk(user_root, followlinks=False)
        if (user_root / INBOX_PHYSICAL).is_dir():
            yield from os.walk(user_root / INBOX_PHYSICAL, followlinks=False)

    for dirpath, dirnames, filenames in _walk_roots():
        dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
        for name in sorted(filenames):
            if scanned >= settings.search_max_files:
                truncated = True
                return {"query": q, "matches": matches, "truncated": truncated}
            if name.startswith(".") or not name.lower().endswith(".md"):
                continue
            fp = os.path.join(dirpath, name)
            if os.path.islink(fp) or not os.path.isfile(fp):
                continue
            scanned += 1
            rel = inbox_map_display(os.path.relpath(fp, user_root))
            name_hit = qn in name.casefold()
            line: int | None = None
            preview: str | None = None
            text: str | None = None
            try:
                if os.path.getsize(fp) <= settings.max_entry_bytes:
                    with open(fp, "rb") as f:
                        text = f.read().decode("utf-8", errors="replace")
            except OSError:
                text = None
            if text is not None:
                idx = text.casefold().find(qn)
                if idx >= 0:
                    line = text.count("\n", 0, idx) + 1
                    start = text.rfind("\n", 0, idx) + 1
                    end = text.find("\n", idx)
                    if end == -1:
                        end = len(text)
                    preview = text[start:end].strip()[:120]
            if not name_hit and line is None:
                continue
            item: dict = {"path": rel}
            if line is not None:
                item["line"] = line
                item["preview"] = preview
            else:
                item["preview"] = name
            matches.append(item)
            if len(matches) >= limit:
                truncated = True
                return {"query": q, "matches": matches, "truncated": truncated}

    return {"query": q, "matches": matches, "truncated": truncated}
