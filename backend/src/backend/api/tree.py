from __future__ import annotations

from fastapi import APIRouter

from ..deps import CurrentUser, DbDep, SettingsDep
from ..services import users as users_svc
from ..services.shares import unread_paths
from ..services.tree import build_tree

router = APIRouter(prefix="/api/tree", tags=["tree"])


@router.get("")
def get_tree(user: CurrentUser, settings: SettingsDep, db: DbDep):
    root = settings.users_root / user.username
    users_svc.ensure_user_dir(settings, user.username)
    return {"root": build_tree(settings, root, unread_paths(db, user))}
