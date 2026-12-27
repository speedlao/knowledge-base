"""Backup：导出结构、roundtrip 恢复、恶意包拒绝、维护冻结、失败回滚。"""
from __future__ import annotations

import io
import json
import tarfile

from tests.conftest import as_user, login, make_user


async def _export_bytes(client) -> bytes:
    r = await client.get("/api/admin/backup")
    assert r.status_code == 200, r.text
    return r.content


def _read_package(data: bytes) -> dict[str, bytes]:
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        return {m.name: tar.extractfile(m).read() for m in tar.getmembers()}


def _make_tgz(files: dict[str, bytes]) -> bytes:
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tar:
        for name, data in files.items():
            info = tarfile.TarInfo(name)
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
    return buf.getvalue()


async def _upload(client, data: bytes):
    return await client.post(
        "/api/admin/backup/import",
        files={"file": ("bk.kbbackup.tgz", data, "application/gzip")},
    )


async def test_export_structure(client, app, settings):
    await as_user(app, settings, client, "boss", is_admin=True)
    await client.put("/api/entries/a.md", json={"content": "你好"})

    members = _read_package(await _export_bytes(client))
    assert set(members) == {"manifest.json", "repo.bundle", "db.sqlite"}
    manifest = json.loads(members["manifest.json"])
    assert manifest["format_version"] == 1
    assert manifest["counts"]["entries"] == 1
    assert manifest["counts"]["users"] == 1
    assert manifest["repo_head"]
    assert len(manifest["checksums"]["repo.bundle"]) == 64


async def test_backup_requires_admin(client, app, settings):
    await as_user(app, settings, client, "alice")
    assert (await client.get("/api/admin/backup")).status_code == 403
    r = await _upload(client, b"garbage")
    assert r.status_code == 403


async def test_import_roundtrip(client, app, settings):
    await as_user(app, settings, client, "boss", is_admin=True)
    await client.put("/api/entries/a.md", json={"content": "v1"})
    make_user(app, settings, "alice")
    snapshot = await _export_bytes(client)

    # 备份之后制造"新"状态
    await client.put("/api/entries/a.md", json={"content": "v2"})
    await client.put("/api/entries/gone.md", json={"content": "x"})
    make_user(app, settings, "bob")

    r = await _upload(client, snapshot)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["preview"]["counts"]["entries"] == 1
    assert body["preview"]["counts"]["users"] == 2  # boss + alice（无 bob）

    r = await client.post(f"/api/admin/backup/import/{body['token']}/confirm")
    assert r.status_code == 200, r.text
    assert r.json()["safety_backup"].startswith("auto-preimport-")

    # sessions 已整体换到备份点 → 重新登录
    await client.post("/api/auth/logout")
    await as_user(app, settings, client, "boss", is_admin=True)
    r = await client.get("/api/entries/a.md")
    assert r.status_code == 200
    assert r.json()["content"] == "v1"
    assert (await client.get("/api/entries/gone.md")).status_code == 404
    # bob 被回掉，alice 仍在
    assert (await login(client, "bob")).status_code in (401, 403)
    await client.post("/api/auth/logout")
    assert (await login(client, "alice")).status_code == 200


async def test_import_rejects_tampered(client, app, settings):
    await as_user(app, settings, client, "boss", is_admin=True)
    await client.put("/api/entries/a.md", json={"content": "v1"})
    good = await _export_bytes(client)

    # 非 tar
    r = await _upload(client, b"garbage-bytes")
    assert r.status_code == 422 and r.json()["error"]["code"] == "backup_invalid"

    # 恶意成员（路径穿越）
    evil = _make_tgz({"manifest.json": b"{}", "../evil": b"x", "repo.bundle": b"", "db.sqlite": b""})
    r = await _upload(client, evil)
    assert r.status_code == 422 and r.json()["error"]["code"] == "backup_invalid"

    members = _read_package(good)

    # 版本过新
    m = dict(members)
    manifest = json.loads(m["manifest.json"])
    manifest["format_version"] = 99
    m["manifest.json"] = json.dumps(manifest).encode()
    r = await _upload(client, _make_tgz(m))
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "backup_unsupported_version"

    # 篡改 bundle → 校验和不匹配
    m = dict(members)
    m["repo.bundle"] = m["repo.bundle"][:-1]
    r = await _upload(client, _make_tgz(m))
    assert r.status_code == 422 and r.json()["error"]["code"] == "backup_invalid"


async def test_staging_cancel(client, app, settings):
    await as_user(app, settings, client, "boss", is_admin=True)
    await client.put("/api/entries/a.md", json={"content": "v1"})
    snapshot = await _export_bytes(client)

    r = await _upload(client, snapshot)
    token = r.json()["token"]
    assert (await client.delete(f"/api/admin/backup/import/{token}")).status_code == 204
    r = await client.post(f"/api/admin/backup/import/{token}/confirm")
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "staging_not_found"


async def test_maintenance_freezes_writes(client, app, settings):
    await as_user(app, settings, client, "alice")
    settings.maintenance_flag.write_text("restoring")
    try:
        r = await client.put("/api/entries/a.md", json={"content": "x"})
        assert r.status_code == 503
        assert r.json()["error"]["code"] == "maintenance"
        # 读不受影响
        assert (await client.get("/api/tree")).status_code == 200
    finally:
        settings.maintenance_flag.unlink(missing_ok=True)
    r = await client.put("/api/entries/a.md", json={"content": "x"})
    assert r.status_code == 201


async def test_commit_rolls_back_on_db_failure(client, app, settings, monkeypatch):
    await as_user(app, settings, client, "boss", is_admin=True)
    await client.put("/api/entries/a.md", json={"content": "v1"})
    snapshot = await _export_bytes(client)
    await client.put("/api/entries/a.md", json={"content": "v2"})

    r = await _upload(client, snapshot)
    token = r.json()["token"]

    calls = {"n": 0}
    orig = app.state.db.replace_from

    def flaky(src):
        calls["n"] += 1
        if calls["n"] == 1:
            raise RuntimeError("模拟磁盘故障")
        return orig(src)

    monkeypatch.setattr(app.state.db, "replace_from", flaky)
    r = await client.post(f"/api/admin/backup/import/{token}/confirm")
    assert r.status_code == 500
    assert r.json()["error"]["code"] == "backup_import_failed"
    assert calls["n"] == 2  # 第二次 = 从自动安全备份回滚

    # repo 与 db 都保持 confirm 前状态：v2 还在
    r = await client.get("/api/entries/a.md")
    assert r.status_code == 200 and r.json()["content"] == "v2"


def _touch_backup(path, mtime: float) -> None:
    path.write_bytes(b"x")
    import os

    os.utime(path, (mtime, mtime))


def test_rotate_prefix_boundary(client, app, settings):
    """auto-* 轮转绝不波及 auto-preimport-*。"""
    from backend.services.backup import BackupService

    svc: BackupService = app.state.backup
    settings.backups_dir.mkdir(parents=True, exist_ok=True)
    for i in range(12):
        _touch_backup(settings.backups_dir / f"auto-2026122{i:02d}-000000.kbbackup.tgz", 1000 + i)
    for i in range(3):
        _touch_backup(settings.backups_dir / f"auto-preimport-2026122{i:02d}-000000.kbbackup.tgz", 900 + i)

    svc.rotate("auto", keep=10)
    assert len(list(settings.backups_dir.glob("auto-2*"))) == 10
    assert len(list(settings.backups_dir.glob("auto-preimport-*"))) == 3
    # 淘汰的是最旧两份
    assert not (settings.backups_dir / "auto-202612200-000000.kbbackup.tgz").exists()
    assert (settings.backups_dir / "auto-202612211-000000.kbbackup.tgz").exists()


async def test_auto_backup_tick(client, app, settings, monkeypatch):
    await as_user(app, settings, client, "boss", is_admin=True)
    await client.put("/api/entries/a.md", json={"content": "v1"})

    svc = app.state.backup
    name = await svc.auto_backup_tick()
    assert name and name.startswith("auto-")
    assert (settings.backups_dir / name).is_file()

    # 失败只吞异常返回 None，不拖垮服务
    async def boom(*a, **k):
        raise RuntimeError("磁盘满")

    monkeypatch.setattr(svc, "export", boom)
    assert await svc.auto_backup_tick() is None


async def test_backup_files_lifecycle(client, app, settings):
    await as_user(app, settings, client, "boss", is_admin=True)
    await client.put("/api/entries/a.md", json={"content": "v1"})

    r = await client.post("/api/admin/backup/run")
    assert r.status_code == 200, r.text
    manual = r.json()
    assert manual["name"].startswith("kb-manual-")
    assert manual["kind"] == "manual"
    assert manual["counts"]["entries"] == 1

    auto_name = await app.state.backup.auto_backup_tick()

    r = await client.get("/api/admin/backup/files")
    assert r.status_code == 200
    files = r.json()["files"]
    names = [f["name"] for f in files]
    assert manual["name"] in names and auto_name in names
    kinds = {f["name"]: f["kind"] for f in files}
    assert kinds[auto_name] == "auto"
    assert all(f["size"] > 0 for f in files)

    r = await client.get(f"/api/admin/backup/files/{manual['name']}")
    assert r.status_code == 200 and len(r.content) == manual["size"]

    r = await client.delete(f"/api/admin/backup/files/{manual['name']}")
    assert r.status_code == 204
    assert (await client.get(f"/api/admin/backup/files/{manual['name']}")).status_code == 404

    # 非法名（不匹配白名单）→ 404，不泄露路径信息
    assert (await client.get("/api/admin/backup/files/..evil.kbbackup.tgz")).status_code == 404
    assert (await client.delete("/api/admin/backup/files/x.kbbackup.tgz")).status_code == 404


async def test_server_side_restore(client, app, settings):
    await as_user(app, settings, client, "boss", is_admin=True)
    await client.put("/api/entries/a.md", json={"content": "v1"})
    manual = (await client.post("/api/admin/backup/run")).json()["name"]

    await client.put("/api/entries/a.md", json={"content": "v2"})

    r = await client.post("/api/admin/backup/import/server", json={"name": manual})
    assert r.status_code == 200, r.text
    assert r.json()["preview"]["counts"]["entries"] == 1

    r = await client.post(f"/api/admin/backup/import/{r.json()['token']}/confirm")
    assert r.status_code == 200, r.text

    # boss 及其会话本身在备份内 → cookie 依旧有效，直接验证内容回滚
    r = await client.get("/api/entries/a.md")
    assert r.status_code == 200 and r.json()["content"] == "v1"


async def test_backup_files_require_admin(client, app, settings):
    await as_user(app, settings, client, "alice")
    assert (await client.get("/api/admin/backup/files")).status_code == 403
    assert (await client.post("/api/admin/backup/run")).status_code == 403
    assert (await client.post("/api/admin/backup/import/server", json={"name": "auto-20261227-000000.kbbackup.tgz"})).status_code == 403


async def test_import_confirm_is_one_shot(client, app, settings):
    """confirm 消费语义：token 取走即锁定（并发取消无法删进行中目录），重复 confirm 明确 404。"""
    await as_user(app, settings, client, "boss", is_admin=True)
    await client.put("/api/entries/keep.md", json={"content": "v1"})
    snapshot = await _export_bytes(client)

    r = await _upload(client, snapshot)
    token = r.json()["token"]
    assert (await client.post(f"/api/admin/backup/import/{token}/confirm")).status_code == 200

    # 已消费：重复 confirm 返回明确 404，而非深入 git 层炸 500
    r = await client.post(f"/api/admin/backup/import/{token}/confirm")
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "staging_not_found"

    # 恢复结果正确且服务健康
    r = await client.get("/api/entries/keep.md")
    assert r.json()["content"] == "v1"
