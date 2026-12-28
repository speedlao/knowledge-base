"""用户 CRUD（仅 admin / CLI 可达）。"""
from __future__ import annotations

import os
from pathlib import Path
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import Settings
from ..db import User, utcnow
from ..errors import ApiError
from ..security.passwords import hash_password
from ..security.pathguard import validate_username

MIN_PASSWORD_LEN = 8

WELCOME_ENTRY = "Markdown Quick Start.md"
_WELCOME_ASSET = Path(__file__).resolve().parent.parent / "resources" / "markdown-quick-start.md"


def write_welcome_file(settings: Settings, username: str) -> str | None:
    """新用户根目录放欢迎条目（已存在则跳过）。返回 repo 相对路径供 git 提交，未写返回 None。"""
    target = settings.users_root / username / WELCOME_ENTRY
    if target.exists():
        return None
    data = _WELCOME_ASSET.read_bytes()
    tmp = target.with_name(f"{target.name}.tmp-{os.getpid()}")
    try:
        with tmp.open("wb") as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, target)
    finally:
        tmp.unlink(missing_ok=True)
    return Path(os.path.relpath(target, settings.repo_dir)).as_posix()


def create_user(db: Session, settings: Settings, username: str, password: str, *, is_admin: bool = False) -> User:
    validate_username(username)
    if len(password) < MIN_PASSWORD_LEN:
        raise ApiError(422, "weak_password", f"密码至少 {MIN_PASSWORD_LEN} 位")
    if db.scalar(select(User).where(User.username == username)) is not None:
        raise ApiError(409, "username_exists", "用户名已存在")
    user = User(username=username, password_hash=hash_password(password), is_admin=is_admin)
    db.add(user)
    db.commit()  # 响应返回前必须可见
    ensure_user_dir(settings, username)
    return user


def ensure_user_dir(settings: Settings, username: str) -> None:
    (settings.users_root / username).mkdir(parents=True, exist_ok=True)


def get_user(db: Session, username: str) -> User:
    user = db.scalar(select(User).where(User.username == username))
    if user is None:
        raise ApiError(404, "user_not_found", "用户不存在")
    return user


def set_password(db: Session, user: User, password: str) -> None:
    if len(password) < MIN_PASSWORD_LEN:
        raise ApiError(422, "weak_password", f"密码至少 {MIN_PASSWORD_LEN} 位")
    user.password_hash = hash_password(password)
    db.commit()


def set_active(db: Session, user: User, active: bool) -> None:
    if not active and user.is_admin and _is_last_admin(db):
        raise ApiError(422, "last_admin", "不能停用最后一个管理员")
    user.is_active = active
    user.disabled_at = None if active else utcnow()
    db.commit()


def set_admin(db: Session, user: User, is_admin: bool) -> None:
    if not is_admin and user.is_admin and _is_last_admin(db):
        raise ApiError(422, "last_admin", "不能撤销最后一个管理员")
    user.is_admin = is_admin
    db.commit()


def _is_last_admin(db: Session) -> int:
    from sqlalchemy import func

    return int(
        db.scalar(
            select(func.count()).select_from(User).where(User.is_admin.is_(True), User.is_active.is_(True))
        )
        or 0
    ) <= 1


def user_dict(u: User) -> dict:
    from ..db import iso

    return {
        "username": u.username,
        "is_admin": u.is_admin,
        "is_active": u.is_active,
        "created_at": iso(u.created_at),
    }
