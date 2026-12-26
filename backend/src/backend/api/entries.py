"""路由注册顺序注意：history 必须先于 entries 注册（/{path:path} 贪婪匹配）。"""
from __future__ import annotations

from fastapi import APIRouter, Response
from pydantic import BaseModel, ConfigDict, Field

from ..deps import CurrentUser, EntryServiceDep

router = APIRouter(prefix="/api/entries", tags=["entries"])


class EntryPutReq(BaseModel):
    content: str
    message: str | None = None
    base_etag: str | None = None


class MoveReq(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    src: str = Field(alias="from")
    dst: str = Field(alias="to")


@router.post("/move")
async def move_entries(user: CurrentUser, body: MoveReq, svc: EntryServiceDep):
    return await svc.move(user, body.src, body.dst)


@router.get("/{path:path}")
async def read_entry(user: CurrentUser, path: str, svc: EntryServiceDep):
    return await svc.read(user, path)


@router.put("/{path:path}")
async def put_entry(
    user: CurrentUser,
    path: str,
    body: EntryPutReq,
    svc: EntryServiceDep,
    response: Response,
):
    status, result = await svc.put(user, path, body.content, body.message, body.base_etag)
    response.status_code = status
    return result


@router.delete("/{path:path}")
async def delete_entry(user: CurrentUser, path: str, svc: EntryServiceDep):
    return await svc.delete(user, path)
