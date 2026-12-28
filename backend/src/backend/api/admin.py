from __future__ import annotations

import logging

from fastapi import APIRouter
from pydantic import BaseModel

from ..deps import AdminUser, DbDep, GitDep, SettingsDep
from ..services import users as users_svc

router = APIRouter(prefix="/api/admin", tags=["admin"])


class UserCreateReq(BaseModel):
    username: str
    password: str
    is_admin: bool = False


class UserPatchReq(BaseModel):
    password: str | None = None
    is_active: bool | None = None
    is_admin: bool | None = None


@router.get("/users")
def list_users(admin: AdminUser, db: DbDep):
    from sqlalchemy import select

    from ..db import User

    rows = db.scalars(select(User).order_by(User.username)).all()
    return {"users": [users_svc.user_dict(u) for u in rows]}


@router.post("/users", status_code=201)
async def create_user(admin: AdminUser, body: UserCreateReq, db: DbDep, settings: SettingsDep, git: GitDep):
    user = users_svc.create_user(db, settings, body.username, body.password, is_admin=body.is_admin)
    rel = users_svc.write_welcome_file(settings, user.username)
    if rel:
        # 欢迎条目入历史尽力而为：提交失败不阻塞建号（文件已原子落盘，未提交态仍可读）
        try:
            await git.commit_paths(user.username, [rel], f"create: {users_svc.WELCOME_ENTRY}")
        except Exception:  # noqa: BLE001
            logging.getLogger(__name__).warning("欢迎条目提交失败：%s", rel, exc_info=True)
    return users_svc.user_dict(user)


@router.patch("/users/{username}")
def patch_user(admin: AdminUser, username: str, body: UserPatchReq, db: DbDep):
    user = users_svc.get_user(db, username)
    if body.password is not None:
        users_svc.set_password(db, user, body.password)
    if body.is_active is not None:
        users_svc.set_active(db, user, body.is_active)
    if body.is_admin is not None:
        users_svc.set_admin(db, user, body.is_admin)
    return users_svc.user_dict(user)
