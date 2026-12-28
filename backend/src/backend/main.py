"""应用工厂：lifespan、中间件、异常处理、路由挂载、SPA 静态托管。"""
from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
import json

from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response
from starlette.exceptions import HTTPException as StarletteHTTPException

from .api import admin, auth, backup, deleted, entries, folders, history, search, shares, tree
from .config import Settings
from .db import Database
from .errors import ApiError, error_body
from .services.backup import BackupService
from .services.auth import LoginRateLimiter
from .services.git import GitError, GitService

log = logging.getLogger("kb")

_MUTATING = {"POST", "PUT", "PATCH", "DELETE"}


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    git = GitService(settings.repo_dir)
    db = Database(settings.db_path)
    limiter = LoginRateLimiter()
    backup_svc = BackupService(settings, git, db)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        git.acquire_process_lock()
        await git.ensure_repo()
        db.create_all()
        settings.users_root.mkdir(parents=True, exist_ok=True)

        auto_task: asyncio.Task | None = None
        if settings.auto_backup_interval_hours > 0:
            async def auto_backup_loop():
                interval = settings.auto_backup_interval_hours * 3600
                while True:
                    await asyncio.sleep(interval)
                    await backup_svc.auto_backup_tick()

            auto_task = asyncio.create_task(auto_backup_loop(), name="kb-auto-backup")
        log.info("Knowledge Base ready (data=%s db=%s)", settings.data_dir, settings.db_path)
        yield
        if auto_task is not None:
            auto_task.cancel()
        git.release_process_lock()

    app = FastAPI(title="Knowledge Base API", docs_url="/api/docs", openapi_url="/api/openapi.json", lifespan=lifespan)
    app.state.settings = settings
    app.state.db = db
    app.state.git = git
    app.state.limiter = limiter
    app.state.backup = backup_svc

    # 恢复窗口：维护标志存在时冻结全部写操作（503），读与备份导入自身除外
    @app.middleware("http")
    async def maintenance_guard(request: Request, call_next):
        p = request.url.path
        if (
            request.method in _MUTATING
            and p.startswith("/api/")
            and not p.startswith("/api/admin/backup")
            and settings.maintenance_flag.exists()
        ):
            return JSONResponse(status_code=503, content=error_body("maintenance", "正在恢复备份，写操作暂停，请稍后重试"))
        return await call_next(request)

    # CSRF：写方法要求自定义头（跨站表单无法附带）
    @app.middleware("http")
    async def csrf_guard(request: Request, call_next):
        if (
            request.method in _MUTATING
            and request.url.path.startswith("/api/")
            and not request.headers.get("x-kb-client")
        ):
            return JSONResponse(status_code=403, content=error_body("missing_client_header", "缺少 X-KB-Client 请求头"))
        return await call_next(request)

    @app.exception_handler(ApiError)
    async def api_error_handler(request: Request, exc: ApiError):
        return JSONResponse(status_code=exc.status, content=error_body(exc.code, exc.message, exc.details))

    @app.exception_handler(GitError)
    async def git_error_handler(request: Request, exc: GitError):
        log.exception("git 操作失败")
        return JSONResponse(status_code=500, content=error_body("git_error", "存储操作失败，请稍后重试"))

    @app.exception_handler(RequestValidationError)
    async def validation_handler(request: Request, exc: RequestValidationError):
        return JSONResponse(status_code=422, content=error_body("invalid_request", "请求格式错误", details=exc.errors()[:5]))

    @app.exception_handler(StarletteHTTPException)
    async def http_exc_handler(request: Request, exc: StarletteHTTPException):
        if exc.status_code == 404 and request.url.path.startswith("/api/"):
            return JSONResponse(status_code=404, content=error_body("not_found", "接口不存在"))
        return JSONResponse(status_code=exc.status_code, content=error_body("http_error", str(exc.detail)))

    @app.get("/api/health")
    def health():
        return {"status": "ok"}

    # 顺序敏感：history 必须先于 entries（/{path:path} 贪婪匹配）
    app.include_router(auth.router)
    app.include_router(admin.router)
    app.include_router(shares.router)
    app.include_router(tree.router)
    app.include_router(search.router)
    app.include_router(history.router)
    app.include_router(deleted.router)
    app.include_router(entries.router)
    app.include_router(folders.router)
    app.include_router(backup.router)

    static_dir: Path | None = settings.static_dir
    root = settings.root_path

    # 子路径部署：nginx 原样转发 /kb/... 时由这里剥离前缀（proxy_pass 不带尾斜杠）
    if root:
        @app.middleware("http")
        async def strip_root(request: Request, call_next):  # type: ignore[no-untyped-def]
            p = request.scope.get("path", "")
            if p == root or p.startswith(root + "/"):
                request.scope["path"] = p[len(root):] or "/"
            return await call_next(request)

    if static_dir is not None and (static_dir / "index.html").is_file():
        static_root = static_dir.resolve()
        index = static_root / "index.html"

        def _render_index() -> HTMLResponse:
            # 注入 <base href>：vite base 为相对路径，资源/深链刷新全靠它解析；
            # 子路径模式同时注入 __KB_BASE__（router basename 与 /api 前缀）并改写 manifest 链接
            html = index.read_text(encoding="utf-8")
            inject = f'<base href="{root}/">'
            if root:
                html = html.replace('href="/manifest.webmanifest"', f'href="{root}/manifest.webmanifest"')
                inject += f'<script>window.__KB_BASE__="{root}";</script>'
            else:
                inject += '<script>window.__KB_BASE__="";</script>'
            html = html.replace("<head>", "<head>" + inject, 1)
            return HTMLResponse(html)

        @app.get("/{full_path:path}")
        async def spa(full_path: str):
            if full_path.startswith("api/"):
                return JSONResponse(status_code=404, content=error_body("not_found", "接口不存在"))
            if full_path == "manifest.webmanifest":
                # start_url/scope 是前端构建期根绝对路径；子路径部署必须动态改写，
                # 否则 iOS「添加到主屏幕」的图标会打开 /（跳过 web_root）白屏
                manifest = json.loads((static_root / "manifest.webmanifest").read_text(encoding="utf-8"))
                manifest["start_url"] = f"{root}/"
                manifest["scope"] = f"{root}/"
                return Response(json.dumps(manifest, ensure_ascii=False), media_type="application/manifest+json")
            candidate = (static_root / full_path).resolve()
            if candidate.is_file() and candidate.is_relative_to(static_root):
                return FileResponse(candidate)
            return _render_index()

    return app
