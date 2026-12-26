from __future__ import annotations

from fastapi import APIRouter, Query
from pydantic import BaseModel

from ..deps import CurrentUser, HistoryServiceDep

router = APIRouter(prefix="/api/entries", tags=["history"])


class RestoreReq(BaseModel):
    sha: str


@router.get("/{path:path}/history")
async def history(user: CurrentUser, path: str, svc: HistoryServiceDep, limit: int = 50, offset: int = 0):
    return {"commits": await svc.history(user, path, limit=limit, offset=offset)}


@router.get("/{path:path}/diff")
async def diff(
    user: CurrentUser,
    path: str,
    svc: HistoryServiceDep,
    from_: str = Query(alias="from"),
    to: str | None = None,
):
    return await svc.diff(user, path, from_, to)


@router.get("/{path:path}/history/{sha}")
async def content_at(user: CurrentUser, path: str, sha: str, svc: HistoryServiceDep):
    return await svc.content_at(user, path, sha)


@router.post("/{path:path}/restore")
async def restore(user: CurrentUser, path: str, body: RestoreReq, svc: HistoryServiceDep):
    return await svc.restore(user, path, body.sha)
