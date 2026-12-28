from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel

from ..deps import CurrentUser, DbDep, GitDep, SettingsDep
from ..services.shares import ShareService, list_contacts

router = APIRouter(prefix="/api/shares", tags=["shares"])


class ShareReq(BaseModel):
    path: str
    to: str


@router.post("", status_code=201)
async def create_share(body: ShareReq, user: CurrentUser, db: DbDep, settings: SettingsDep, git: GitDep):
    return await ShareService(settings, git).share(db, user, path=body.path, to=body.to)


@router.get("/recipients")
def recipients(user: CurrentUser, db: DbDep):
    return {"recipients": list_contacts(db, user.id)}
