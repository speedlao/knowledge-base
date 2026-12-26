from __future__ import annotations

from fastapi import APIRouter

from ..deps import CurrentUser, SettingsDep
from ..services import users as users_svc
from ..services.tree import build_tree

router = APIRouter(prefix="/api/tree", tags=["tree"])


@router.get("")
def get_tree(user: CurrentUser, settings: SettingsDep):
    root = settings.users_root / user.username
    users_svc.ensure_user_dir(settings, user.username)
    return {"root": build_tree(settings, root)}
