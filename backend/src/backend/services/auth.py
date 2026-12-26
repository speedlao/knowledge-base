"""登录、会话签发/校验/滑动续期、登录限流。"""
from __future__ import annotations

import time
from collections import defaultdict, deque

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import Settings
from ..db import User, UserSession, utcnow
from ..errors import ApiError
from ..security.passwords import dummy_verify, verify_password
from ..security.sessions import hash_token, new_token

_FAIL_WINDOW_S = 15 * 60
_MAX_FAILS = 5
_TOUCH_THROTTLE_S = 60


class LoginRateLimiter:
    def __init__(self) -> None:
        self._fails: dict[tuple[str, str], deque[float]] = defaultdict(deque)

    def _prune(self, key: tuple[str, str]) -> deque[float]:
        q = self._fails[key]
        now = time.monotonic()
        while q and now - q[0] > _FAIL_WINDOW_S:
            q.popleft()
        return q

    def blocked(self, ip: str, username: str) -> bool:
        return len(self._prune((ip, username))) >= _MAX_FAILS

    def record_fail(self, ip: str, username: str) -> None:
        self._prune((ip, username)).append(time.monotonic())

    def reset(self, ip: str, username: str) -> None:
        self._fails.pop((ip, username), None)

    def clear(self) -> None:
        self._fails.clear()


def login(db: Session, settings: Settings, limiter: LoginRateLimiter, *, ip: str, username: str, password: str, user_agent: str) -> tuple[str, User]:
    if limiter.blocked(ip, username):
        raise ApiError(429, "too_many_attempts", "失败次数过多，请 15 分钟后再试")
    user = db.scalar(select(User).where(User.username == username))
    if user is None:
        dummy_verify(password)
        ok = False
    else:
        ok = verify_password(user.password_hash, password) and user.is_active
    if not ok:
        limiter.record_fail(ip, username)
        raise ApiError(401, "invalid_credentials", "用户名或密码错误")
    limiter.reset(ip, username)
    token, _ = create_session(db, user, user_agent=user_agent, ttl_days=settings.session_ttl_days)
    return token, user


def create_session(db: Session, user: User, *, user_agent: str, ttl_days: int) -> tuple[str, UserSession]:
    token = new_token()
    now = utcnow()
    rec = UserSession(
        token_hash=hash_token(token),
        user_id=user.id,
        created_at=now,
        last_seen_at=now,
        expires_at=now.replace() ,
        user_agent=(user_agent or "")[:255],
    )
    from datetime import timedelta

    rec.expires_at = now + timedelta(days=ttl_days)
    db.add(rec)
    db.commit()  # 响应返回前必须可见，避免客户端紧随其后的请求 401
    return token, rec


def user_from_token(db: Session, settings: Settings, token: str) -> User:
    from datetime import timedelta

    rec = db.scalar(select(UserSession).where(UserSession.token_hash == hash_token(token)))
    if rec is None or rec.expires_at < utcnow():
        raise ApiError(401, "unauthorized", "未登录或会话已过期")
    user = db.get(User, rec.user_id)
    if user is None or not user.is_active:
        raise ApiError(401, "unauthorized", "未登录或账号已停用")
    now = utcnow()
    if (now - rec.last_seen_at).total_seconds() > _TOUCH_THROTTLE_S:
        rec.last_seen_at = now
        rec.expires_at = now + timedelta(days=settings.session_ttl_days)
    return user


def destroy_token(db: Session, token: str) -> None:
    rec = db.scalar(select(UserSession).where(UserSession.token_hash == hash_token(token)))
    if rec is not None:
        db.delete(rec)
        db.commit()
