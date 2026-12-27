"""备份管理端点（admin only）：导出下载 / 上传暂存 / 确认导入。

契约：
  GET    /api/admin/backup                    → 流式下载 .kbbackup.tgz
  POST   /api/admin/backup/import             → multipart 上传，仅校验+暂存 → {token, preview}
  POST   /api/admin/backup/import/{token}/confirm → 执行全量覆盖恢复
  DELETE /api/admin/backup/import/{token}     → 放弃暂存
"""
from __future__ import annotations

import shutil
import tempfile
from pathlib import Path

from fastapi import APIRouter, File, UploadFile
from fastapi.responses import FileResponse, Response
from starlette.background import BackgroundTask

from ..deps import AdminUser, BackupSvcDep
from ..errors import ApiError

router = APIRouter(prefix="/api/admin/backup", tags=["backup"])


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
    staged = svc.get_staged(token)
    return await svc.commit(staged)


@router.delete("/import/{token}", status_code=204)
async def import_cancel(admin: AdminUser, svc: BackupSvcDep, token: str):
    svc.drop(token)
    return Response(status_code=204)
