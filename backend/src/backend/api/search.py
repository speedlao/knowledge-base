from __future__ import annotations

from fastapi import APIRouter

from ..deps import CurrentUser, SettingsDep
from ..services.search import search

router = APIRouter(prefix="/api/search", tags=["search"])


@router.get("")
def search_entries(user: CurrentUser, settings: SettingsDep, q: str, limit: int = 50):
    return search(settings, settings.users_root / user.username, q, limit)
