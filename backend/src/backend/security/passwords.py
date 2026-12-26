"""Argon2id 口令哈希与校验。"""
from __future__ import annotations

import contextlib
from argon2 import PasswordHasher
from argon2.exceptions import Argon2Error

_hasher = PasswordHasher()

# 用户不存在时也执行一次校验以对齐时序，防用户枚举
_DUMMY_HASH = _hasher.hash("kb-timing-equalizer")


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str, password: str) -> bool:
    try:
        return _hasher.verify(password_hash, password)
    except Argon2Error:
        return False


def dummy_verify(password: str) -> None:
    with contextlib.suppress(Argon2Error):
        _hasher.verify(_DUMMY_HASH, password)
