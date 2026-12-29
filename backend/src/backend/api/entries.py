"""路由注册顺序注意：history 必须先于 entries 注册（/{path:path} 贪婪匹配）。"""
from __future__ import annotations

from fastapi import APIRouter, Response
from pydantic import BaseModel, ConfigDict, Field

from ..deps import CurrentUser, DbDep, EntryServiceDep
from ..services.shares import clear_unread, mark_read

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
async def move_entries(user: CurrentUser, body: MoveReq, svc: EntryServiceDep, db: DbDep):
    result = await svc.move(user, body.src, body.dst)
    clear_unread(db, user, body.src)  # 移出收件箱（或删旧位）→ 未读标记随路径消失
    return result


@router.get("/{path:path}")
async def read_entry(user: CurrentUser, path: str, svc: EntryServiceDep, db: DbDep):
    result = await svc.read(user, path)
    mark_read(db, user, path)  # 打开即已读（非收件箱条目为无操作）
    return result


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
async def delete_entry(user: CurrentUser, path: str, svc: EntryServiceDep, db: DbDep):
    result = await svc.delete(user, path)
    clear_unread(db, user, path)
    return result
