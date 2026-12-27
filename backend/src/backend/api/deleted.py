"""最近删除（当前用户）：列表 + 一键恢复最近版本。"""
from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from ..deps import CurrentUser, HistoryServiceDep

router = APIRouter(prefix="/api/deleted", tags=["deleted"])


@router.get("")
async def list_deleted(user: CurrentUser, svc: HistoryServiceDep, limit: int = 30):
    return {"items": await svc.recently_deleted(user, limit=min(limit, 100))}


class RestoreLatestReq(BaseModel):
    path: str


@router.post("/restore")
async def restore_latest(user: CurrentUser, svc: HistoryServiceDep, body: RestoreLatestReq):
    return await svc.restore_latest(user, body.path)
