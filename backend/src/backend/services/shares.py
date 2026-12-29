"""ShareService：条目分享（文件复制语义，零映射关系）+ 分享对象历史。design-v1.1 §3/§6。"""
from __future__ import annotations

import logging
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import Settings
from ..db import InboxUnread, SharedContact, User, iso, utcnow
from ..errors import ApiError
from ..security.pathguard import INBOX_PHYSICAL, INBOX_VIRTUAL, inbox_map_read, resolve_user_path, validate_entry_path
from .entries import _atomic_write
from .git import GitService

log = logging.getLogger("kb.shares")

_MAX_DUP = 999


class ShareService:
    def __init__(self, settings: Settings, git: GitService):
        self.settings = settings
        self.git = git

    async def share(self, db: Session, sharer: User, *, path: str, to: str) -> dict:
        # 1) 源：虚拟世界 PathGuard 全量校验 → 物理映射（允许源在收件箱 = 转发）
        root = self.settings.users_root / sharer.username
        mapped_src = inbox_map_read(path)
        src = resolve_user_path(root, path, entry=True)
        if mapped_src != path:
            src = root / mapped_src
        if not src.is_file():
            raise ApiError(404, "entry_not_found", "条目不存在")
        data = src.read_bytes()

        # 2) 接收者：统一 422（不区分不存在/停用，收窄枚举面）；路径一律用 DB 规范名
        to = to.strip()
        if to.casefold() == sharer.username.casefold():
            raise ApiError(422, "share_to_self", "不能分享给自己")
        recipient = db.scalar(select(User).where(User.username == to))
        if recipient is None or not recipient.is_active:
            raise ApiError(422, "recipient_not_found", "接收用户不存在或不可用")

        # 3) 落点：收件箱/发件人层级 + 重名 (N) 去重
        sender = sharer.username  # DB 规范名，杜绝请求体注入伪造层级
        target_dir = self.settings.users_root / recipient.username / INBOX_PHYSICAL / sender
        target_dir.mkdir(parents=True, exist_ok=True)
        src_name = Path(mapped_src).name
        final = src_name
        n = 1
        while (target_dir / final).exists():
            n += 1
            if n > _MAX_DUP:
                raise ApiError(409, "too_many_duplicates", "对方收件箱重名过多，请清理后再试")
            stem = src_name[:-3] if src_name.lower().endswith(".md") else src_name
            final = f"{stem} ({n}).md"
        # 读写闭环一致性：副本名必须能通过接收方的 PathGuard 读取（分享落盘不走 guard）
        validate_entry_path(final)

        # 4) 原子写 + git 入库（author = 分享者：在接收者库中保留来源追溯；
        #    接收者后续编辑写入自然转为接收者本人）
        _atomic_write(target_dir / final, data)
        display_rel = f"{INBOX_VIRTUAL}/{sender}/{final}"
        full = f"users/{recipient.username}/{INBOX_PHYSICAL}/{sender}/{final}"
        try:
            await self.git.commit_paths(sender, [full], f"create: {display_rel} ← shared by {sender}")
        except Exception:  # noqa: BLE001 — 提交失败不回滚副本（未提交态可读，与欢迎条目同策略）
            log.warning("分享条目 git 提交失败：%s", full, exc_info=True)

        # 5) 分享对象历史 upsert
        row = db.scalar(
            select(SharedContact).where(SharedContact.sharer_id == sharer.id, SharedContact.recipient == recipient.username)
        )
        if row:
            row.last_shared_at = utcnow()
            row.share_count += 1
        else:
            db.add(SharedContact(sharer_id=sharer.id, recipient=recipient.username))
        # 未读标记：接收者未打开前在树上挂角标（重复分享同名已存在则不重复计）
        if not db.scalar(
            select(InboxUnread).where(InboxUnread.user_id == recipient.id, InboxUnread.path == display_rel)
        ):
            db.add(InboxUnread(user_id=recipient.id, path=display_rel))
        db.commit()

        return {"to": recipient.username, "path": display_rel, "name": final, "deduped": final != src_name}


def list_contacts(db: Session, sharer_id: int, *, limit: int = 50) -> list[dict]:
    rows = db.scalars(
        select(SharedContact)
        .where(SharedContact.sharer_id == sharer_id)
        .order_by(SharedContact.last_shared_at.desc())
        .limit(limit)
    ).all()
    return [
        {"username": r.recipient, "last_shared_at": iso(r.last_shared_at), "share_count": r.share_count}
        for r in rows
    ]


# ── 未读标记维护 ────────────────────────────────────────────
def unread_paths(db: Session, user: User) -> set[str]:
    return set(db.scalars(select(InboxUnread.path).where(InboxUnread.user_id == user.id)))


def mark_read(db: Session, user: User, rel: str) -> None:
    db.query(InboxUnread).filter_by(user_id=user.id, path=rel).delete()
    db.commit()


def clear_unread(db: Session, user: User, rel: str, *, subtree: bool = False) -> None:
    """条目删除/移出清精确记录；目录删除连子树前缀清理。"""
    q = db.query(InboxUnread).filter(InboxUnread.user_id == user.id)
    if subtree:
        q = q.filter((InboxUnread.path == rel) | InboxUnread.path.startswith(f"{rel}/"))
    else:
        q = q.filter(InboxUnread.path == rel)
    q.delete()
    db.commit()
