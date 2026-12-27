"""web_root（KB_ROOT_PATH）子路径部署：前缀剥离、index 注入、api/资源可达。"""
from __future__ import annotations

import pytest
from httpx import ASGITransport, AsyncClient
from pydantic import ValidationError

from backend.config import Settings
from backend.main import create_app

INDEX = (
    '<!doctype html><html><head><title>kb</title>'
    '<link rel="manifest" href="/manifest.webmanifest"></head>'
    '<body><div id="root"></div></body></html>'
)


def make_settings(tmp_path, root_path: str) -> Settings:
    st = Settings(data_dir=tmp_path / "data", db_path=tmp_path / "kb.db", root_path=root_path)
    static = tmp_path / "static"
    static.mkdir()
    (static / "index.html").write_text(INDEX, encoding="utf-8")
    (static / "assets").mkdir()
    (static / "assets" / "a.js").write_text("console.log(1)", encoding="utf-8")
    (static / "manifest.webmanifest").write_text("{}", encoding="utf-8")
    return st.model_copy(update={"static_dir": static})


async def make_client(app):
    app.state.git.acquire_process_lock()
    await app.state.git.ensure_repo()
    app.state.db.create_all()
    c = AsyncClient(transport=ASGITransport(app=app), base_url="http://kb")
    c.headers["X-KB-Client"] = "web"
    return c


async def test_webroot_serves_under_prefix(tmp_path):
    app = create_app(make_settings(tmp_path, "/kb"))
    c = await make_client(app)

    r = await c.get("/kb/")
    assert r.status_code == 200
    assert '<base href="/kb/">' in r.text
    assert 'window.__KB_BASE__="/kb"' in r.text
    # manifest 链接改写为子路径
    assert 'href="/kb/manifest.webmanifest"' in r.text

    # 资源与深链（SPA fallback）
    r = await c.get("/kb/assets/a.js")
    assert r.status_code == 200 and r.text == "console.log(1)"
    r = await c.get("/kb/h/some/deep.md")
    assert '<base href="/kb/">' in r.text

    # api：带前缀与不带前缀都可达
    assert (await c.get("/kb/api/health")).json() == {"status": "ok"}
    assert (await c.get("/api/health")).json() == {"status": "ok"}

    # PWA manifest：start_url/scope 动态改写为 web_root（iOS 主屏图标启动路径）
    r = await c.get("/kb/manifest.webmanifest")
    assert r.status_code == 200
    mf = r.json()
    assert mf["start_url"] == "/kb/" and mf["scope"] == "/kb/"
    assert "application/manifest+json" in r.headers["content-type"]

    # api 404 仍返回 JSON 错误体
    r = await c.get("/kb/api/nope")
    assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"


async def test_root_default_injects_slash_base(tmp_path):
    app = create_app(make_settings(tmp_path, ""))
    c = await make_client(app)
    r = await c.get("/")
    assert '<base href="/">' in r.text
    assert 'window.__KB_BASE__="";' in r.text
    # 根路径模式 manifest 不改写
    assert 'href="/manifest.webmanifest"' in r.text
    assert (await c.get("/api/health")).status_code == 200
    mf = (await c.get("/manifest.webmanifest")).json()
    assert mf["start_url"] == "/" and mf["scope"] == "/"


def test_root_path_normalization():
    assert Settings(root_path="kb").root_path == "/kb"
    assert Settings(root_path="/kb/").root_path == "/kb"
    assert Settings(root_path=" /a/b ").root_path == "/a/b"
    assert Settings(root_path="").root_path == ""
    for bad in ("/kb/../x", "/..", "//", "/kb//x", "/.hidden"):
        with pytest.raises(ValidationError):
            Settings(root_path=bad)
