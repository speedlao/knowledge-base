"""Search：文件名 + 内容匹配、行号、空查询。"""
from __future__ import annotations

from tests.conftest import as_user


async def test_search(client, app, settings):
    await as_user(app, settings, client, "alice")
    await client.put("/api/entries/notes/alpha.md", json={"content": "前言\n这是一个 Needle 关键词的段落\n结尾"})
    await client.put("/api/entries/needle-design.md", json={"content": "无关内容"})
    await client.put("/api/entries/gamma.md", json={"content": "完全无关"})

    r = await client.get("/api/search", params={"q": "needle"})
    assert r.status_code == 200
    body = r.json()
    paths = {m["path"] for m in body["matches"]}
    assert "notes/alpha.md" in paths  # 内容命中
    assert "needle-design.md" in paths  # 文件名命中
    assert "gamma.md" not in paths

    alpha = next(m for m in body["matches"] if m["path"] == "notes/alpha.md")
    assert alpha["line"] == 2
    assert "Needle" in alpha["preview"]
    named = next(m for m in body["matches"] if m["path"] == "needle-design.md")
    assert "line" not in named or named.get("line") is None


async def test_search_empty_query(client, app, settings):
    await as_user(app, settings, client, "alice")
    assert (await client.get("/api/search", params={"q": "  "})).status_code == 422


async def test_search_limit(client, app, settings):
    await as_user(app, settings, client, "alice")
    for i in range(5):
        await client.put(f"/api/entries/f{i}.md", json={"content": f"word {i}"})
    r = await client.get("/api/search", params={"q": "word", "limit": 3})
    body = r.json()
    assert len(body["matches"]) == 3
    assert body["truncated"] is True
