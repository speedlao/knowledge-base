"""备份管理端点（admin only）：导出下载 / 服务器备份中心 / 上传暂存 / 确认导入。

契约：
  GET    /api/admin/backup                    → 流式下载 .kbbackup.tgz
  GET    /api/admin/backup/files              → 服务器备份列表
  GET    /api/admin/backup/files/{name}       → 下载指定备份
  DELETE /api/admin/backup/files/{name}       → 删除指定备份
  POST   /api/admin/backup/run                → 立即备份一份到服务器
  POST   /api/admin/backup/import             → multipart 上传，仅校验+暂存 → {token, preview}
  POST   /api/admin/backup/import/server      → 对服务器上的备份执行校验+暂存
  POST   /api/admin/backup/import/{token}/confirm → 执行全量覆盖恢复
  DELETE /api/admin/backup/import/{token}     → 放弃暂存
"""
from __future__ import annotations

import json
import re
import shutil
import tarfile
import tempfile
from pathlib import Path

from fastapi import APIRouter, File, UploadFile
from pydantic import BaseModel
from fastapi.responses import FileResponse, Response
from starlette.background import BackgroundTask

from ..config import Settings
from ..deps import AdminUser, BackupSvcDep, SettingsDep
from ..errors import ApiError

# 严格白名单：仅四类合法生成的文件名，天然免疫路径穿越
_BACKUP_NAME_RE = re.compile(r"^(auto|auto-preimport|kb-backup|kb-manual)-\d{8}-\d{6}\.kbbackup\.tgz$")

router = APIRouter(prefix="/api/admin/backup", tags=["backup"])


def _resolve_backup_file(settings: Settings, name: str) -> Path:
    if not _BACKUP_NAME_RE.match(name):
        raise ApiError(404, "not_found", "备份文件不存在")
    p = settings.backups_dir / name
    if not p.is_file():
        raise ApiError(404, "not_found", "备份文件不存在")
    return p


def _file_info(p: Path) -> dict:
    if p.name.startswith("auto-preimport-"):
        kind = "safety"
    elif p.name.startswith("auto-"):
        kind = "auto"
    else:
        kind = "manual"
    info: dict = {"name": p.name, "kind": kind, "size": p.stat().st_size, "exported_at": None, "counts": None}
    try:  # manifest 是 tar 首个成员，读取代价小；坏包仍出现在列表但字段留空
        with tarfile.open(p, "r:gz") as tar:
            f = tar.extractfile("manifest.json")
            if f is not None:
                m = json.loads(f.read())
                info["exported_at"] = m.get("exported_at")
                info["counts"] = m.get("counts")
    except Exception:
        pass
    return info


@router.get("/files")
def list_backup_files(admin: AdminUser, settings: SettingsDep):
    files = sorted(settings.backups_dir.glob("*.kbbackup.tgz"), key=lambda p: p.name, reverse=True)
    return {"files": [_file_info(p) for p in files]}


@router.get("/files/{name}")
def download_backup_file(admin: AdminUser, settings: SettingsDep, name: str):
    p = _resolve_backup_file(settings, name)
    return FileResponse(p, filename=name, media_type="application/gzip")


@router.delete("/files/{name}", status_code=204)
async def delete_backup_file(admin: AdminUser, settings: SettingsDep, name: str):
    _resolve_backup_file(settings, name).unlink()
    return Response(status_code=204)


@router.post("/run")
async def run_backup(admin: AdminUser, svc: BackupSvcDep, settings: SettingsDep):
    rec = await svc.export(settings.backups_dir, prefix="kb-manual")
    return _file_info(rec.path)


class ServerImportReq(BaseModel):
    name: str


@router.post("/import/server")
async def import_from_server(admin: AdminUser, svc: BackupSvcDep, settings: SettingsDep, body: ServerImportReq):
    p = _resolve_backup_file(settings, body.name)
    staged = await svc.stage(p)
    return {"token": staged.token, "expires_in": 900, "preview": staged.preview}


@router.get("")
async def export_backup(admin: AdminUser, svc: BackupSvcDep):
    tmp_parent = Path(tempfile.mkdtemp(prefix="kb-export-"))
    try:
        rec = await svc.export(tmp_parent)
    except Exception:
        shutil.rmtree(tmp_parent, ignore_errors=True)
        raise
    return FileResponse(
        rec.path,
        filename=rec.name,
        media_type="application/gzip",
        background=BackgroundTask(shutil.rmtree, tmp_parent, True),
    )


@router.post("/import")
async def import_upload(admin: AdminUser, svc: BackupSvcDep, file: UploadFile = File(...)):  # noqa: B008
    fd, tmp_name = tempfile.mkstemp(prefix="kb-import-", suffix=".kbbackup.tgz")
    tmp = Path(tmp_name)
    try:
        with open(fd, "wb") as f:
            while chunk := await file.read(1024 * 1024):
                f.write(chunk)
        staged = await svc.stage(tmp)
    except ApiError:
        tmp.unlink(missing_ok=True)
        raise
    except Exception as e:
        tmp.unlink(missing_ok=True)
        raise ApiError(422, "backup_invalid", "上传不可读，请重试") from e
    finally:
        tmp.unlink(missing_ok=True)
    return {"token": staged.token, "expires_in": 900, "preview": staged.preview}


@router.post("/import/{token}/confirm")
async def import_confirm(admin: AdminUser, svc: BackupSvcDep, token: str):
    staged = svc.consume(token)  # 取走即锁定：并发取消不再能删除进行中的暂存
    try:
        return await svc.commit(staged)
    finally:
        shutil.rmtree(staged.dir, ignore_errors=True)


@router.delete("/import/{token}", status_code=204)
async def import_cancel(admin: AdminUser, svc: BackupSvcDep, token: str):
    svc.drop(token)
    return Response(status_code=204)
