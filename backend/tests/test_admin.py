"""Admin 用户管理。"""
from __future__ import annotations

from tests.conftest import PASSWORD, as_user, login, make_user


async def test_admin_user_lifecycle(client, app, settings):
    make_user(app, settings, "admin0", is_admin=True)
    await as_user(app, settings, client, "admin0", is_admin=True)

    r = await client.post("/api/admin/users", json={"username": "bob", "password": PASSWORD})
    assert r.status_code == 201
    assert r.json()["username"] == "bob" and r.json()["is_admin"] is False

    r = await client.get("/api/admin/users")
    assert [u["username"] for u in r.json()["users"]] == ["admin0", "bob"]

    # 重名
    assert (await client.post("/api/admin/users", json={"username": "bob", "password": PASSWORD})).status_code == 409
    # 弱密码 / 非法用户名
    assert (await client.post("/api/admin/users", json={"username": "carol", "password": "short"})).status_code == 422
    assert (await client.post("/api/admin/users", json={"username": "Bad Name", "password": PASSWORD})).status_code == 422

    # 用户目录被初始化
    assert (settings.users_root / "bob").is_dir()

    # 重置密码
    assert (await client.patch("/api/admin/users/bob", json={"password": "newpassword9"})).status_code == 200
    client.cookies.clear()
    assert (await login(client, "bob", PASSWORD)).status_code == 401
    assert (await login(client, "bob", "newpassword9")).status_code == 200


async def test_last_admin_protection(client, app, settings):
    make_user(app, settings, "admin0", is_admin=True)
    await as_user(app, settings, client, "admin0", is_admin=True)
    r = await client.patch("/api/admin/users/admin0", json={"is_active": False})
    assert r.status_code == 422 and r.json()["error"]["code"] == "last_admin"
    r = await client.patch("/api/admin/users/admin0", json={"is_admin": False})
    assert r.status_code == 422


async def test_enable_disable_roundtrip(client, app, settings):
    make_user(app, settings, "admin0", is_admin=True)
    await as_user(app, settings, client, "admin0", is_admin=True)
    await client.post("/api/admin/users", json={"username": "dave", "password": PASSWORD})

    # 停用 dave：管理员会话
    assert (await client.patch("/api/admin/users/dave", json={"is_active": False})).status_code == 200

    # dave 无会话尝试登录 → 401（换用管理员会话前后需重新登录）
    client.cookies.clear()
    assert (await login(client, "dave")).status_code == 401

    assert (await login(client, "admin0")).status_code == 200
    assert (await client.patch("/api/admin/users/dave", json={"is_active": True})).status_code == 200

    client.cookies.clear()
    assert (await login(client, "dave")).status_code == 200


async def test_new_user_welcome_entry(client, app, settings):
    """建号自带欢迎条目：位于新用户根目录、内容正确、可重复创建不报错。"""
    from urllib.parse import quote

    from backend.services.users import WELCOME_ENTRY, write_welcome_file

    make_user(app, settings, "admin0", is_admin=True)
    await as_user(app, settings, client, "admin0", is_admin=True)
    assert (await client.post("/api/admin/users", json={"username": "bob", "password": PASSWORD})).status_code == 201

    client.cookies.clear()
    assert (await login(client, "bob", PASSWORD)).status_code == 200
    r = await client.get(f"/api/entries/{quote(WELCOME_ENTRY)}")
    assert r.status_code == 200
    assert r.json()["content"].startswith("# Markdown")
    # 根目录（无子路径分隔）
    assert "/" not in WELCOME_ENTRY

    # 幂等：文件已存在时跳过
    assert write_welcome_file(settings, "bob") is None
