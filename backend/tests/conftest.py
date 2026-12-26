from __future__ import annotations

import pytest
from httpx import ASGITransport, AsyncClient

from backend.config import Settings
from backend.main import create_app
from backend.services.users import create_user as svc_create_user

PASSWORD = "passw0rd123"


@pytest.fixture
def settings(tmp_path):
    return Settings(data_dir=tmp_path / "data", db_path=tmp_path / "kb.db")


@pytest.fixture
def app(settings):
    return create_app(settings)


@pytest.fixture
async def client(app, settings):
    app.state.git.acquire_process_lock()
    await app.state.git.ensure_repo()
    app.state.db.create_all()
    settings.users_root.mkdir(parents=True, exist_ok=True)
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://kb") as c:
        c.headers["X-KB-Client"] = "web"
        yield c


def make_user(app, settings, username: str, *, is_admin: bool = False) -> None:
    from sqlalchemy import select

    from backend.db import User

    with app.state.db.session() as s:
        if s.scalar(select(User).where(User.username == username)) is not None:
            return  # 幂等
        svc_create_user(s, settings, username, PASSWORD, is_admin=is_admin)


async def login(client, username: str, password: str = PASSWORD):
    return await client.post("/api/auth/login", json={"username": username, "password": password})


async def as_user(app, settings, client, username: str, *, is_admin: bool = False):
    """创建用户并登录（client cookie 生效）。"""
    make_user(app, settings, username, is_admin=is_admin)
    r = await login(client, username)
    assert r.status_code == 200, r.text
    return r
