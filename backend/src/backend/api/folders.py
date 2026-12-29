from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from ..deps import CurrentUser, DbDep, EntryServiceDep
from ..services.shares import clear_unread

router = APIRouter(prefix="/api/folders", tags=["folders"])


class FolderCreateReq(BaseModel):
    path: str


@router.post("", status_code=201)
async def create_folder(user: CurrentUser, body: FolderCreateReq, svc: EntryServiceDep):
    return await svc.create_folder(user, body.path)


@router.delete("/{path:path}")
async def delete_folder(user: CurrentUser, path: str, svc: EntryServiceDep, db: DbDep, recursive: bool = False):
    result = await svc.delete_folder(user, path, recursive)
    clear_unread(db, user, path, subtree=True)  # 删发件人层级/整箱连未读一起清
    return result
