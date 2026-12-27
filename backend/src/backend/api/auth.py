from __future__ import annotations

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel

from ..deps import CurrentUser, DbDep, LimiterDep, SettingsDep
from ..security.sessions import COOKIE_NAME
from ..services import auth as auth_svc

router = APIRouter(tags=["auth"])


class LoginReq(BaseModel):
    username: str
    password: str


class ChangePasswordReq(BaseModel):
    old_password: str
    new_password: str


@router.post("/api/auth/login")
def login(
    body: LoginReq,
    request: Request,
    response: Response,
    db: DbDep,
    settings: SettingsDep,
    limiter: LimiterDep,
):
    ip = request.client.host if request.client else "unknown"
    token, user = auth_svc.login(
        db,
        settings,
        limiter,
        ip=ip,
        username=body.username,
        password=body.password,
        user_agent=request.headers.get("user-agent", ""),
    )
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=settings.session_ttl_days * 86400,
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
        path="/",
    )
    return {"username": user.username, "is_admin": user.is_admin}


@router.post("/api/auth/logout", status_code=204)
def logout(request: Request, response: Response, db: DbDep):
    token = request.cookies.get(COOKIE_NAME)
    if token:
        auth_svc.destroy_token(db, token)
    response.delete_cookie(COOKIE_NAME, path="/")


@router.get("/api/me")
def me(user: CurrentUser):
    return {"username": user.username, "is_admin": user.is_admin}


@router.post("/api/auth/change-password")
def change_password(
    body: ChangePasswordReq,
    request: Request,
    user: CurrentUser,
    db: DbDep,
    limiter: LimiterDep,
):
    auth_svc.change_password(
        db,
        limiter,
        ip=request.client.host if request.client else "unknown",
        user=user,
        current_token=request.cookies.get(COOKIE_NAME, ""),
        old_password=body.old_password,
        new_password=body.new_password,
    )
    return {"ok": True}
