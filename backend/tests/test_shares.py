"""v1.1 条目分享与收件箱 —— design-v1.1.md §11 验收用例。"""
from __future__ import annotations

import json
from urllib.parse import quote

from httpx import ASGITransport, AsyncClient

from tests.conftest import PASSWORD, as_user, login, make_user

INBOX = "收件箱"



def _inbox_of(nodes: list) -> dict:
    """收件箱恒置末位（v1.1.3），按 system 标记取节点。"""
    return next(n for n in nodes if n.get("system") == "inbox")

async def _user_client(app, username: str) -> AsyncClient:
    c = AsyncClient(transport=ASGITransport(app=app), base_url="http://t")
    c.headers["X-KB-Client"] = "web"
    assert (await login(c, username)).status_code == 200
    return c


async def _setup(app, settings, client):
    """admin 建 alice/bob/carol；client 会话归 alice，alice 建源条目。"""
    make_user(app, settings, "admin0", is_admin=True)
    await as_user(app, settings, client, "admin0", is_admin=True)
    for name in ("alice", "bob", "carol"):
        assert (await client.post("/api/admin/users", json={"username": name, "password": PASSWORD})).status_code == 201
    client.cookies.clear()
    assert (await login(client, "alice")).status_code == 200
    assert (await client.put("/api/entries/笔记/纪要.md", json={"content": "# 纪要\n唯一词quux"})).status_code in (200, 201)


# ── 1 基础：复制语义 + 树注入 ────────────────────────────────
async def test_share_basic(client, app, settings):
    await _setup(app, settings, client)
    bob = await _user_client(app, "bob")

    r = await client.post("/api/shares", json={"path": "笔记/纪要.md", "to": "bob"})
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["to"] == "bob" and body["path"] == f"{INBOX}/alice/纪要.md" and body["deduped"] is False

    tree = (await bob.get("/api/tree")).json()
    nodes = tree["root"]
    last = nodes[-1]
    assert last["name"] == INBOX and last["system"] == "inbox"  # 恒置末位 + 系统标记
    assert last["children"][0]["name"] == "alice"

    r = await bob.get(f"/api/entries/{quote(f'{INBOX}/alice/纪要.md')}")
    assert r.status_code == 200 and "唯一词quux" in r.json()["content"]

    # 独立副本：分享者改源，接收方不动
    await client.put("/api/entries/笔记/纪要.md", json={"content": "# 纪要 改过"})
    r = await bob.get(f"/api/entries/{quote(f'{INBOX}/alice/纪要.md')}")
    assert "唯一词quux" in r.json()["content"]
    await bob.aclose()


# ── 2 校验矩阵 ──────────────────────────────────────────────
async def test_share_validations(client, app, settings):
    await _setup(app, settings, client)

    r = await client.post("/api/shares", json={"path": "笔记/纪要.md", "to": "ghost"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "recipient_not_found"

    r = await client.post("/api/shares", json={"path": "笔记/纪要.md", "to": "alice"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "share_to_self"

    r = await client.post("/api/shares", json={"path": "不存在.md", "to": "bob"})
    assert r.status_code == 404 and r.json()["error"]["code"] == "entry_not_found"

    # 停用用户 → 与不存在同码同文案
    await as_user(app, settings, client, "admin0")  # 切回 admin 会话
    assert (await client.patch("/api/admin/users/bob", json={"is_active": False})).status_code == 200
    client.cookies.clear()
    assert (await login(client, "alice")).status_code == 200
    r = await client.post("/api/shares", json={"path": "笔记/纪要.md", "to": "bob"})
    assert r.status_code == 422 and r.json()["error"]["code"] == "recipient_not_found"
    assert "不可用" in r.json()["error"]["message"]


# ── 3 重名去重 + 转发 ───────────────────────────────────────
async def test_share_dedup_and_forward(client, app, settings):
    await _setup(app, settings, client)
    bob = await _user_client(app, "bob")

    for expect_name in ("纪要.md", "纪要 (2).md", "纪要 (3).md"):
        r = await client.post("/api/shares", json={"path": "笔记/纪要.md", "to": "bob"})
        assert r.status_code == 201 and r.json()["name"] == expect_name

    # 回归：带 (N) 去重名的副本必须可正常读取（PathGuard 字符白名单需放行括号）
    r = await bob.get(f"/api/entries/{quote(f'{INBOX}/alice/纪要 (2).md')}")
    assert r.status_code == 200, r.text
    assert "唯一词quux" in r.json()["content"]

    # bob 转发收到的副本（源在收件箱内 = 转发）
    carol = await _user_client(app, "carol")
    r = await bob.post("/api/shares", json={"path": f"{INBOX}/alice/纪要.md", "to": "carol"})
    assert r.status_code == 201 and r.json()["path"] == f"{INBOX}/bob/纪要.md"
    r = await carol.get(f"/api/entries/{quote(f'{INBOX}/bob/纪要.md')}")
    assert "唯一词quux" in r.json()["content"]
    await bob.aclose()
    await carol.aclose()


# ── 4 行为矩阵（design-v1.1 §4）─────────────────────────────
async def test_inbox_rules(client, app, settings):
    await _setup(app, settings, client)
    assert (await client.post("/api/shares", json={"path": "笔记/纪要.md", "to": "bob"})).status_code == 201
    bob = await _user_client(app, "bob")

    async def code_of(method, url, **kw):
        return (await getattr(bob, method)(url, **kw)).status_code

    # 收件箱内自建 → 403
    assert await code_of("put", f"/api/entries/{quote(f'{INBOX}/私货.md')}", json={"content": "x"}) == 403
    assert await code_of("post", "/api/folders", json={"path": f"{INBOX}/新目录"}) == 403
    # 移入 / 收件箱内改名互移 → 403
    await bob.put("/api/entries/普通.md", json={"content": "x"})
    assert await code_of("post", "/api/entries/move", json={"from": "普通.md", "to": f"{INBOX}/塞进来.md"}) == 403
    assert await code_of("post", "/api/entries/move", json={"from": f"{INBOX}/alice/纪要.md", "to": f"{INBOX}/alice/改名.md"}) == 403
    # 编辑收到的副本 ✔
    r = await bob.put(f"/api/entries/{quote(f'{INBOX}/alice/纪要.md')}", json={"content": "接收者改过"})
    assert r.status_code == 200
    # 移出到普通目录 ✔
    r = await bob.post("/api/entries/move", json={"from": f"{INBOX}/alice/纪要.md", "to": "我的纪要.md"})
    assert r.status_code == 200
    # 发件人层级删除：源侧处置，允许（删空后收件箱节点消失）
    assert (await bob.delete(f"/api/folders/{quote(f'{INBOX}/alice')}?recursive=true")).status_code == 200
    assert INBOX not in [n["name"] for n in (await bob.get("/api/tree")).json()["root"]]
    await bob.aclose()


# ── 4b 物理路径不可达 / 树不泄露 ────────────────────────────
async def test_physical_hidden(client, app, settings):
    await _setup(app, settings, client)
    await client.post("/api/shares", json={"path": "笔记/纪要.md", "to": "bob"})
    bob = await _user_client(app, "bob")

    assert (await bob.get("/api/entries/%2Ekb-inbox/alice/纪要.md")).status_code == 422  # PathGuard 隐藏段
    blob = json.dumps((await bob.get("/api/tree")).json(), ensure_ascii=False)
    assert ".kb-inbox" not in blob and INBOX in blob
    # 搜索覆盖收件箱且输出虚拟路径
    r = await bob.get("/api/search", params={"q": "唯一词quux"})
    paths = [m["path"] for m in r.json()["matches"]]
    assert f"{INBOX}/alice/纪要.md" in paths
    await bob.aclose()


# ── 5 git：author=分享者，接收者编辑后转本人 ────────────────
async def test_git_authorship(client, app, settings):
    await _setup(app, settings, client)
    await client.post("/api/shares", json={"path": "笔记/纪要.md", "to": "bob"})
    bob = await _user_client(app, "bob")

    hist = (await bob.get(f"/api/entries/{quote(f'{INBOX}/alice/纪要.md')}/history")).json()
    commits = hist["commits"]
    assert commits[-1]["author"] == "alice" and "← shared by alice" in commits[-1]["message"]

    await bob.put(f"/api/entries/{quote(f'{INBOX}/alice/纪要.md')}", json={"content": "bob 改"})
    hist = (await bob.get(f"/api/entries/{quote(f'{INBOX}/alice/纪要.md')}/history")).json()
    commits = hist["commits"]
    assert commits[0]["author"] == "bob"  # 后续写入转为接收者
    await bob.aclose()


# ── 6 历史表 ────────────────────────────────────────────────
async def test_contacts_history(client, app, settings):
    await _setup(app, settings, client)
    await client.post("/api/shares", json={"path": "笔记/纪要.md", "to": "bob"})
    await client.post("/api/shares", json={"path": "笔记/纪要.md", "to": "carol"})
    await client.post("/api/shares", json={"path": "笔记/纪要.md", "to": "bob"})

    r = await client.get("/api/shares/recipients")
    rows = r.json()["recipients"]
    assert [x["username"] for x in rows] == ["bob", "carol"]  # 最近使用倒序
    assert rows[0]["share_count"] == 2 and rows[1]["share_count"] == 1

    # 隔离：bob 的历史不含 alice 的记录
    bob = await _user_client(app, "bob")
    assert (await bob.get("/api/shares/recipients")).json()["recipients"] == []
    await bob.aclose()


# ── 7 最近删除显示虚拟路径 ──────────────────────────────────
async def test_deleted_shows_virtual(client, app, settings):
    await _setup(app, settings, client)
    await client.post("/api/shares", json={"path": "笔记/纪要.md", "to": "bob"})
    bob = await _user_client(app, "bob")

    assert (await bob.delete(f"/api/entries/{quote(f'{INBOX}/alice/纪要.md')}")).status_code == 200
    items = (await bob.get("/api/deleted")).json()["items"]
    assert any(i["path"] == f"{INBOX}/alice/纪要.md" for i in items)
    await bob.aclose()


# ── 8 维护模式冻结分享 ──────────────────────────────────────
async def test_share_blocked_in_maintenance(client, app, settings):
    await _setup(app, settings, client)
    flag = settings.data_dir.parent / ".kb.maintenance"
    flag.write_text("")
    try:
        r = await client.post("/api/shares", json={"path": "笔记/纪要.md", "to": "bob"})
        assert r.status_code == 503
    finally:
        flag.unlink()


# ── 9 未读角标 ──────────────────────────────────────────────
async def test_unread_badges(client, app, settings):
    await _setup(app, settings, client)
    bob = await _user_client(app, "bob")

    assert (await client.post("/api/shares", json={"path": "笔记/纪要.md", "to": "bob"})).status_code == 201
    await client.put("/api/entries/另一篇.md", json={"content": "第二篇"})
    assert (await client.post("/api/shares", json={"path": "另一篇.md", "to": "bob"})).status_code == 201

    inbox = _inbox_of((await bob.get("/api/tree")).json()["root"])
    assert inbox["system"] == "inbox" and inbox["unread"] == 2
    sender = inbox["children"][0]
    assert sender["unread"] == 2
    assert all(e.get("unread") is True for e in sender["children"])

    # 打开一篇 → 计数减一、该条目未读消失
    assert (await bob.get(f"/api/entries/{quote(f'{INBOX}/alice/纪要.md')}")).status_code == 200
    inbox = _inbox_of((await bob.get("/api/tree")).json()["root"])
    assert inbox["unread"] == 1
    flags = {e["name"]: e.get("unread") for e in inbox["children"][0]["children"]}
    assert flags["纪要.md"] is None and flags["另一篇.md"] is True

    # 未读条目被移出 → 标记随路径清理
    assert (await bob.post("/api/entries/move", json={"from": f"{INBOX}/alice/另一篇.md", "to": "我的另一篇.md"})).status_code == 200
    inbox = _inbox_of((await bob.get("/api/tree")).json()["root"])
    assert "unread" not in inbox  # 仅剩已读的纪要副本

    # 删除发件人层级（含未读）→ 再分享同名重新出现未读
    assert (await bob.delete(f"/api/folders/{quote(f'{INBOX}/alice')}?recursive=true")).status_code == 200
    assert (await client.post("/api/shares", json={"path": "笔记/纪要.md", "to": "bob"})).status_code == 201
    inbox = _inbox_of((await bob.get("/api/tree")).json()["root"])
    assert inbox["unread"] == 1
    await bob.aclose()
