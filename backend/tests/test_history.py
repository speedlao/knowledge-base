"""History：列表、版本内容、diff、restore、跨路径 sha 隔离。"""
from __future__ import annotations

from tests.conftest import as_user


async def test_history_and_restore(client, app, settings):
    await as_user(app, settings, client, "alice")
    await client.put("/api/entries/doc.md", json={"content": "v1\n"})
    await client.put("/api/entries/doc.md", json={"content": "v2\n"})
    await client.put("/api/entries/doc.md", json={"content": "v3\n"})

    r = await client.get("/api/entries/doc.md/history")
    commits = r.json()["commits"]
    assert [c["message"] for c in commits] == ["update: doc.md", "update: doc.md", "create: doc.md"]

    # 第一个版本内容
    first = commits[-1]["sha"]
    r = await client.get(f"/api/entries/doc.md/history/{first}")
    assert r.status_code == 200
    assert r.json()["content"] == "v1\n"

    # diff v1 → v2
    second = commits[-2]["sha"]
    r = await client.get("/api/entries/doc.md/diff", params={"from": first, "to": second})
    assert r.status_code == 200
    assert "-v1" in r.json()["diff"] and "+v2" in r.json()["diff"]

    # restore 到 v1 → 内容恢复且生成新 commit
    r = await client.post("/api/entries/doc.md/restore", json={"sha": first})
    assert r.status_code == 200
    assert (await client.get("/api/entries/doc.md")).json()["content"] == "v1\n"
    commits = (await client.get("/api/entries/doc.md/history")).json()["commits"]
    assert commits[0]["message"].startswith("restore: doc.md @")


async def test_history_sha_isolation(client, app, settings):
    await as_user(app, settings, client, "alice")
    await client.put("/api/entries/a.md", json={"content": "a"})
    sha_a = (await client.get("/api/entries/a.md/history")).json()["commits"][0]["sha"]

    await client.put("/api/entries/b.md", json={"content": "b"})
    # a.md 的 sha 不属于 b.md 历史
    assert (await client.get(f"/api/entries/b.md/history/{sha_a}")).status_code == 404
    assert (await client.post("/api/entries/b.md/restore", json={"sha": sha_a})).status_code == 404
    assert (await client.get("/api/entries/b.md/diff", params={"from": sha_a})).status_code == 404


async def test_history_bad_sha(client, app, settings):
    await as_user(app, settings, client, "alice")
    await client.put("/api/entries/a.md", json={"content": "a"})
    assert (await client.get("/api/entries/a.md/history/zzzz")).status_code == 404


async def test_deleted_entry_history_and_restore(client, app, settings):
    """删除后仍可按路径追溯历史并恢复。"""
    await as_user(app, settings, client, "alice")
    await client.put("/api/entries/notes/deep.md", json={"content": "# 深度内容 v1"})
    await client.put("/api/entries/notes/deep.md", json={"content": "# 深度内容 v2"})
    r = await client.delete("/api/entries/notes/deep.md")
    assert r.status_code == 200
    assert (await client.get("/api/entries/notes/deep.md")).status_code == 404

    # 历史仍可查（git log --follow 追溯已删除路径）
    r = await client.get("/api/entries/notes/deep.md/history")
    assert r.status_code == 200, r.text
    commits = r.json()["commits"]
    assert len(commits) >= 2
    create_sha = commits[-1]["sha"]  # create commit

    # 旧版本内容可读
    r = await client.get(f"/api/entries/notes/deep.md/history/{create_sha[:7]}")
    assert r.status_code == 200
    assert r.json()["content"] == "# 深度内容 v1"

    # 恢复 → 条目回到树中
    r = await client.post("/api/entries/notes/deep.md/restore", json={"sha": create_sha})
    assert r.status_code == 200, r.text
    r = await client.get("/api/entries/notes/deep.md")
    assert r.status_code == 200
    assert r.json()["content"] == "# 深度内容 v1"


async def test_recently_deleted_and_restore_latest(client, app, settings):
    await as_user(app, settings, client, "alice")
    await client.put("/api/entries/notes/gone.md", json={"content": "# gone v1"})
    await client.put("/api/entries/notes/gone.md", json={"content": "# gone v2"})
    assert (await client.delete("/api/entries/notes/gone.md")).status_code == 200
    await client.put("/api/entries/notes/keep.md", json={"content": "# keep"})

    r = await client.get("/api/deleted")
    assert r.status_code == 200
    items = r.json()["items"]
    assert [i["path"] for i in items] == ["notes/gone.md"]
    assert items[0]["deleted_by"] == "alice"

    # 恢复最近可读取版本（v2，而非删除 commit）
    r = await client.post("/api/deleted/restore", json={"path": "notes/gone.md"})
    assert r.status_code == 200, r.text
    r = await client.get("/api/entries/notes/gone.md")
    assert r.json()["content"] == "# gone v2"

    # 恢复后从列表消失
    r = await client.get("/api/deleted")
    assert r.json()["items"] == []

    # 用户隔离：bob 看不到 alice 的删除记录
    await as_user(app, settings, client, "bob")
    r = await client.get("/api/deleted")
    assert r.json()["items"] == []
