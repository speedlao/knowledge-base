"""FastAPI 依赖：db / settings / git / 当前用户 / admin。"""
from __future__ import annotations

from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from .config import Settings
from .db import Database, User
from .errors import ApiError
from .security.sessions import COOKIE_NAME
from .services.auth import LoginRateLimiter, user_from_token
from .services.backup import BackupService
from .services.entries import EntryService
from .services.git import GitService
from .services.history import HistoryService


def get_db(request: Request) -> Session:
    db: Database = request.app.state.db
    with db.session() as s:
        yield s


def get_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_git(request: Request) -> GitService:
    return request.app.state.git


def get_backup_service(request: Request) -> BackupService:
    return request.app.state.backup


def get_limiter(request: Request) -> LoginRateLimiter:
    return request.app.state.limiter


def get_entry_service(request: Request) -> EntryService:
    return EntryService(request.app.state.settings, request.app.state.git)


def get_history_service(request: Request) -> HistoryService:
    return HistoryService(request.app.state.settings, request.app.state.git)


def current_user(
    request: Request,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> User:
    token = request.cookies.get(COOKIE_NAME)
    if not token:
        raise ApiError(401, "unauthorized", "未登录")
    return user_from_token(db, settings, token)


def require_admin(user: User = Depends(current_user)) -> User:
    if not user.is_admin:
        raise ApiError(403, "forbidden", "需要管理员权限")
    return user


DbDep = Annotated[Session, Depends(get_db)]
SettingsDep = Annotated[Settings, Depends(get_settings)]
GitDep = Annotated[GitService, Depends(get_git)]
LimiterDep = Annotated[LoginRateLimiter, Depends(get_limiter)]
EntryServiceDep = Annotated[EntryService, Depends(get_entry_service)]
HistoryServiceDep = Annotated[HistoryService, Depends(get_history_service)]
BackupSvcDep = Annotated[BackupService, Depends(get_backup_service)]
CurrentUser = Annotated[User, Depends(current_user)]
AdminUser = Annotated[User, Depends(require_admin)]
