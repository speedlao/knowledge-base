"""Entries / Tree / Folders / Move：CRUD、ETag 冲突、路径安全、隔离。"""
from __future__ import annotations

from tests.conftest import as_user, make_user


async def test_entry_crud_flow(client, app, settings):
    await as_user(app, settings, client, "alice")

    r = await client.put("/api/entries/notes/x.md", json={"content": "# 你好"})
    assert r.status_code == 201, r.text
    etag = r.json()["etag"]
    assert r.json()["commit_sha"]

    r = await client.get("/api/entries/notes/x.md")
    assert r.status_code == 200
    body = r.json()
    assert body["content"] == "# 你好"
    assert body["etag"] == etag
    assert body["last_commit"]["message"] == "create: notes/x.md"
    assert body["last_commit"]["author"] == "alice"

    r = await client.put("/api/entries/notes/x.md", json={"content": "# 你好2", "base_etag": etag})
    assert r.status_code == 200
    etag2 = r.json()["etag"]
    assert etag2 != etag

    # 无变化的重复保存：commit_sha None
    r = await client.put("/api/entries/notes/x.md", json={"content": "# 你好2", "base_etag": etag2})
    assert r.status_code == 200
    assert r.json()["commit_sha"] is None

    r = await client.delete("/api/entries/notes/x.md")
    assert r.status_code == 200
    r = await client.get("/api/entries/notes/x.md")
    assert r.status_code == 404


async def test_etag_conflict(client, app, settings):
    await as_user(app, settings, client, "alice")
    r = await client.put("/api/entries/a.md", json={"content": "v1"})
    good_etag = r.json()["etag"]
    await client.put("/api/entries/a.md", json={"content": "v2"})  # 另一处更新
    r = await client.put("/api/entries/a.md", json={"content": "v3", "base_etag": good_etag})
    assert r.status_code == 409
    err = r.json()["error"]
    assert err["code"] == "conflict"
    assert err["details"]["content"] == "v2"
    assert err["details"]["etag"] != good_etag


async def test_invalid_paths(client, app, settings):
    await as_user(app, settings, client, "alice")
    r = await client.put("/api/entries/no_ext", json={"content": "x"})
    assert r.status_code == 422
    r = await client.put("/api/entries/a%2F..%2F..%2Fescape.md", json={"content": "x"})
    assert r.status_code == 422
    r = await client.put("/api/entries/.git/hooks.md", json={"content": "x"})
    assert r.status_code == 422
    r = await client.put("/api/entries/ok%3Aevil.md", json={"content": "x"})
    assert r.status_code == 422


async def test_size_limit(client, app, settings):
    await as_user(app, settings, client, "alice")
    settings.max_entry_bytes = 50  # EntryService 持有同一 Settings 实例，调用时读取
    r = await client.put("/api/entries/big.md", json={"content": "x" * 100})
    assert r.status_code == 413
    assert r.json()["error"]["code"] == "too_large"


async def test_folders_and_tree(client, app, settings):
    await as_user(app, settings, client, "alice")
    r = await client.post("/api/folders", json={"path": "项目"})
    assert r.status_code == 201
    r = await client.post("/api/folders", json={"path": "项目"})
    assert r.status_code == 409

    await client.put("/api/entries/项目/计划.md", json={"content": "p"})
    r = await client.get("/api/tree")
    assert r.status_code == 200
    root = r.json()["root"]
    assert root[0]["name"] == "项目" and root[0]["type"] == "dir"
    assert root[0]["children"][0]["name"] == "计划.md"
    assert root[0]["children"][0]["type"] == "entry"

    r = await client.delete("/api/folders/项目")
    assert r.status_code == 409  # 非空
    r = await client.delete("/api/folders/项目", params={"recursive": "true"})
    assert r.status_code == 200
    assert await client.get("/api/tree") is not None
    assert (await client.get("/api/tree")).json()["root"] == []


async def test_move(client, app, settings):
    await as_user(app, settings, client, "alice")
    await client.put("/api/entries/a.md", json={"content": "a"})
    r = await client.post("/api/entries/move", json={"from": "a.md", "to": "sub/b.md"})
    assert r.status_code == 200
    r = await client.get("/api/entries/sub/b.md")
    assert r.status_code == 200
    # 历史跟随重命名
    r = await client.get("/api/entries/sub/b.md/history")
    msgs = [c["message"] for c in r.json()["commits"]]
    assert "create: a.md" in msgs and "move: a.md -> sub/b.md" in msgs

    # 错误情形
    assert (await client.post("/api/entries/move", json={"from": "sub/b.md", "to": "c.txt"})).status_code == 422
    await client.put("/api/entries/c.md", json={"content": "c"})
    assert (await client.post("/api/entries/move", json={"from": "sub/b.md", "to": "c.md"})).status_code == 409
    await client.post("/api/folders", json={"path": "d"})
    assert (await client.post("/api/entries/move", json={"from": "d", "to": "d/inner"})).status_code == 422
    assert (await client.post("/api/entries/move", json={"from": "none.md", "to": "z.md"})).status_code == 404


async def test_user_isolation(client, app, settings):
    make_user(app, settings, "alice")
    make_user(app, settings, "bob")
    await as_user(app, settings, client, "alice")
    await client.put("/api/entries/secret.md", json={"content": "alice only"})

    client.cookies.clear()
    await as_user(app, settings, client, "bob")
    r = await client.get("/api/entries/secret.md")
    assert r.status_code == 404
    tree_paths = [n["path"] for n in (await client.get("/api/tree")).json()["root"]]
    assert "secret.md" not in tree_paths
    r = await client.get("/api/search", params={"q": "alice only"})
    assert r.json()["matches"] == []
