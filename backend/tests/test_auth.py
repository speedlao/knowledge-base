"""认证：登录/会话/权限/限流/CSRF 头。"""
from __future__ import annotations

from tests.conftest import PASSWORD, as_user, login, make_user


async def test_me_unauthenticated(client):
    r = await client.get("/api/me")
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "unauthorized"


async def test_login_and_me(client, app, settings):
    await as_user(app, settings, client, "alice")
    r = await client.get("/api/me")
    assert r.status_code == 200
    assert r.json() == {"username": "alice", "is_admin": False}


async def test_login_wrong_password(client, app, settings):
    make_user(app, settings, "alice")
    r = await login(client, "alice", "wrong-password")
    assert r.status_code == 401
    assert "用户名或密码错误" in r.json()["error"]["message"]
    r = await login(client, "nobody", PASSWORD)
    assert r.status_code == 401


async def test_login_rate_limit(client, app, settings):
    make_user(app, settings, "alice")
    for _ in range(5):
        r = await login(client, "alice", "bad-password-x")
        assert r.status_code == 401
    r = await login(client, "alice", PASSWORD)  # 正确密码也被限流
    assert r.status_code == 429
    assert r.json()["error"]["code"] == "too_many_attempts"


async def test_logout(client, app, settings):
    await as_user(app, settings, client, "alice")
    r = await client.post("/api/auth/logout")
    assert r.status_code == 204
    r = await client.get("/api/me")
    assert r.status_code == 401


async def test_non_admin_forbidden_on_admin_api(client, app, settings):
    await as_user(app, settings, client, "alice")
    r = await client.get("/api/admin/users")
    assert r.status_code == 403


async def test_mutating_requires_client_header(client, app, settings):
    await as_user(app, settings, client, "alice")
    r = await client.post("/api/folders", json={"path": "x"}, headers={"X-KB-Client": ""})
    assert r.status_code == 403
    assert r.json()["error"]["code"] == "missing_client_header"


async def test_disabled_user_cannot_login_or_use_session(client, app, settings):
    # 两个 admin：admin0 停用普通用户 alice（alice 持有效会话）
    make_user(app, settings, "admin0", is_admin=True)
    await as_user(app, settings, client, "admin0", is_admin=True)
    make_user(app, settings, "alice")
    r = await client.patch("/api/admin/users/alice", json={"is_active": False})
    assert r.status_code == 200
    r = await client.get("/api/me")  # 管理员自己的会话仍有效
    assert r.status_code == 200

    # alice 用被停用的账号登录 → 401
    client.cookies.clear()
    r = await login(client, "alice")
    assert r.status_code == 401


async def test_health_without_auth(client):
    r = await client.get("/api/health")
    assert r.status_code == 200


async def test_change_password(client, app, settings):
    from httpx import ASGITransport, AsyncClient

    from backend.db import User
    from backend.security.sessions import COOKIE_NAME
    from backend.services import auth as auth_svc
    from sqlalchemy import select

    await as_user(app, settings, client, "carol")
    with app.state.db.session() as s:
        user = s.scalar(select(User).where(User.username == "carol"))
        token2, _sess2 = auth_svc.create_session(s, user, user_agent="other", ttl_days=7)

    client_b = AsyncClient(transport=ASGITransport(app=app), base_url="http://kb")
    client_b.headers["X-KB-Client"] = "web"
    client_b.cookies.set(COOKIE_NAME, token2)
    assert (await client_b.get("/api/me")).status_code == 200

    # 改密：当前设备保持登录，其他设备被踢
    r = await client.post(
        "/api/auth/change-password",
        json={"old_password": PASSWORD, "new_password": "brand-new-pass-1"},
    )
    assert r.status_code == 200, r.text
    assert (await client.get("/api/me")).status_code == 200
    assert (await client_b.get("/api/me")).status_code == 401

    # 旧密码失效，新密码可登录
    assert (await login(client, "carol", PASSWORD)).status_code == 401
    assert (await login(client, "carol", "brand-new-pass-1")).status_code == 200


async def test_change_password_wrong_old(client, app, settings):
    await as_user(app, settings, client, "dave")
    r = await client.post(
        "/api/auth/change-password",
        json={"old_password": "totally-wrong-1", "new_password": "whatever-1234"},
    )
    assert r.status_code == 401
    # 会话未受影响，密码未变
    assert (await client.get("/api/me")).status_code == 200
    assert (await login(client, "dave")).status_code == 200
    # 弱新密码被策略拒绝
    r = await client.post(
        "/api/auth/change-password",
        json={"old_password": PASSWORD, "new_password": "short"},
    )
    assert r.status_code == 422
