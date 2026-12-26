"""会话 token：随机生成、库中仅存 SHA-256。"""
from __future__ import annotations

import hashlib
import secrets

COOKIE_NAME = "kb_session"


def new_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()
