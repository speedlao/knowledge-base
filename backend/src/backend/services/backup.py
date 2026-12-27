"""BackupService：全局备份导出 / 暂存校验 / 排他导入（doc/backup-plan.md）。

备份包 *.kbbackup.tgz（成员白名单，路径穿越/异类成员一律拒绝）：
  manifest.json   {format_version, exported_at, app_version, repo_head, counts, checksums}
  repo.bundle     git bundle —— 全部用户内容 + 完整历史（真相源）
  db.sqlite       SQLite 一致性快照（users/sessions，经 sqlite backup API）
"""
from __future__ import annotations

import hashlib
import json
import logging
import secrets
import shutil
import sqlite3
import tarfile
import tempfile
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from ..config import Settings
from ..db import Database
from ..errors import ApiError
from .git import GitService

log = logging.getLogger("kb")

BACKUP_FORMAT_VERSION = 1
SUPPORTED_FORMAT_VERSIONS = {1}
MEMBER_WHITELIST = ("manifest.json", "repo.bundle", "db.sqlite")
STAGING_TTL_S = 15 * 60


def _sha256(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def _sqlite_check_counts(p: Path) -> dict[str, int]:
    con = sqlite3.connect(f"file:{p}?mode=ro", uri=True)
    try:
        if con.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise ApiError(422, "backup_invalid", "备份包内数据库完整性校验失败")
        return {
            "users": con.execute("SELECT COUNT(*) FROM users").fetchone()[0],
            "sessions": con.execute("SELECT COUNT(*) FROM sessions").fetchone()[0],
        }
    except sqlite3.DatabaseError as e:
        raise ApiError(422, "backup_invalid", "备份包内数据库已损坏") from e
    finally:
        con.close()


@dataclass(frozen=True)
class BackupRecord:
    path: Path
    name: str
    manifest: dict


@dataclass
class StagedBackup:
    token: str
    dir: Path
    manifest: dict
    preview: dict
    expires_at: float


class BackupService:
    def __init__(self, settings: Settings, git: GitService, db: Database):
        self.settings = settings
        self.git = git
        self.db = db
        self._staged: dict[str, StagedBackup] = {}

    # ── 导出 ────────────────────────────────────────────────
    async def export(self, dest_dir: Path, *, prefix: str = "kb-backup") -> BackupRecord:
        dest_dir.mkdir(parents=True, exist_ok=True)
        await self.git.ensure_repo()  # 幂等：CLI 在全新数据目录也能导出
        ts = time.strftime("%Y%m%d-%H%M%S", time.gmtime())
        tmp = dest_dir / f".tmp-{ts}-{secrets.token_hex(4)}"
        tmp.mkdir()
        try:
            bundle = tmp / "repo.bundle"
            dbsnap = tmp / "db.sqlite"
            await self.git.bundle_create(bundle)

            src = sqlite3.connect(f"file:{self.db.path}?mode=ro", uri=True)
            dst = sqlite3.connect(dbsnap)
            try:
                with dst:
                    src.backup(dst)
            finally:
                src.close()
                dst.close()

            counts = _sqlite_check_counts(dbsnap)
            rc, out, _ = await self.git._git(
                "ls-tree", "-r", "--name-only", "HEAD", "--", "users", check=False
            )
            counts["entries"] = sum(1 for line in out.splitlines() if line.endswith(".md")) if rc == 0 else 0
            _, head, _ = await self.git._git("rev-parse", "HEAD")

            manifest = {
                "format_version": BACKUP_FORMAT_VERSION,
                "exported_at": datetime.now(UTC).isoformat(timespec="seconds"),
                "app_version": "1.0",
                "repo_head": head.strip(),
                "counts": counts,
                "checksums": {"repo.bundle": _sha256(bundle), "db.sqlite": _sha256(dbsnap)},
            }
            (tmp / "manifest.json").write_text(
                json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
            )

            name = f"{prefix}-{ts}.kbbackup.tgz"
            final = dest_dir / name
            with tarfile.open(final, "w:gz") as tar:
                for m in MEMBER_WHITELIST:
                    tar.add(tmp / m, arcname=m)
            return BackupRecord(path=final, name=name, manifest=manifest)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    def rotate(self, prefix: str, keep: int | None = None) -> None:
        """按前缀轮转备份，保留最近 keep 份（默认 settings.backup_keep）。

        时间戳段限定 [0-9] 开头，避免 auto-* 误伤 auto-preimport-*。
        """
        keep = self.settings.backup_keep if keep is None else keep
        files = sorted(
            self.settings.backups_dir.glob(f"{prefix}-[0-9]*.kbbackup.tgz"),
            key=lambda p: p.stat().st_mtime,
        )
        for p in files[: max(0, len(files) - keep)]:
            p.unlink(missing_ok=True)

    async def auto_backup_tick(self) -> str | None:
        """执行一次定时自动备份；失败只记日志不影响服务。返回备份文件名。"""
        try:
            rec = await self.export(self.settings.backups_dir, prefix="auto")
            self.rotate("auto", keep=self.settings.auto_backup_keep)
            log.info("定时自动备份完成：%s", rec.name)
            return rec.name
        except Exception:
            log.exception("定时自动备份失败")
            return None

    # ── 暂存 + 校验 ─────────────────────────────────────────
    async def stage(self, src_file: Path) -> StagedBackup:
        self._gc_staged()
        if not src_file.is_file():
            raise ApiError(422, "backup_invalid", "文件不存在或不可读")
        if src_file.stat().st_size > self.settings.max_backup_bytes:
            raise ApiError(413, "backup_too_large", f"备份包超过 {self.settings.max_backup_bytes} 字节上限")

        token = secrets.token_hex(16)
        sdir = self.settings.backups_dir / "staging" / token
        sdir.mkdir(parents=True, exist_ok=True)
        try:
            try:
                with tarfile.open(src_file, "r:gz") as tar:
                    members = tar.getmembers()
                    for m in members:
                        if not m.isfile() or m.name not in MEMBER_WHITELIST:
                            raise ApiError(422, "backup_invalid", f"备份包含有非法成员：{m.name!r}")
                    if {m.name for m in members} != set(MEMBER_WHITELIST):
                        raise ApiError(422, "backup_invalid", "备份包成员不完整")
                    tar.extractall(sdir, filter="data")
            except ApiError:
                raise
            except (tarfile.TarError, EOFError) as e:
                raise ApiError(422, "backup_invalid", "不是有效的备份包（解压失败）") from e

            try:
                manifest = json.loads((sdir / "manifest.json").read_text(encoding="utf-8"))
            except (json.JSONDecodeError, OSError) as e:
                raise ApiError(422, "backup_invalid", "manifest.json 无法解析") from e

            fv = manifest.get("format_version")
            if fv not in SUPPORTED_FORMAT_VERSIONS:
                raise ApiError(422, "backup_unsupported_version", f"备份格式版本 {fv!r} 不受支持，请先升级应用再导入")

            checksums = manifest.get("checksums") or {}
            for member in ("repo.bundle", "db.sqlite"):
                want = checksums.get(member)
                if not want or _sha256(sdir / member) != want:
                    raise ApiError(422, "backup_invalid", f"校验和不匹配：{member}")

            bundle = sdir / "repo.bundle"
            if not await self.git.bundle_verify(bundle):
                raise ApiError(422, "backup_invalid", "git bundle 校验失败")
            heads = await self.git.bundle_heads(bundle)
            if not heads:
                raise ApiError(422, "backup_invalid", "备份包内仓库为空（无引用）")
            repo_head = heads[0].split(" ", 1)[0]

            preview_dir = sdir / "preview"
            await self.git.clone_bundle(bundle, preview_dir)
            rc, out, _ = await self.git._git(
                "ls-tree", "-r", "--name-only", "HEAD", "--", "users", check=False, cwd=preview_dir
            )
            entries = sum(1 for line in out.splitlines() if line.endswith(".md")) if rc == 0 else 0
            shutil.rmtree(preview_dir, ignore_errors=True)

            preview = {
                "exported_at": manifest.get("exported_at"),
                "repo_head": repo_head,
                "counts": {**_sqlite_check_counts(sdir / "db.sqlite"), "entries": entries},
            }
        except Exception:
            shutil.rmtree(sdir, ignore_errors=True)
            raise

        staged = StagedBackup(token=token, dir=sdir, manifest=manifest, preview=preview, expires_at=time.monotonic() + STAGING_TTL_S)
        self._staged[token] = staged
        return staged

    def get_staged(self, token: str) -> StagedBackup:
        self._gc_staged()
        staged = self._staged.get(token)
        if staged is None:
            raise ApiError(404, "staging_not_found", "暂存不存在或已过期，请重新上传")
        return staged

    def drop(self, token: str) -> None:
        staged = self._staged.pop(token, None)
        if staged:
            shutil.rmtree(staged.dir, ignore_errors=True)

    def consume(self, token: str) -> StagedBackup:
        """确认取走：从注册表摘除（confirm 恰好一次），此后取消/gc 均不再触碰该暂存目录，
        避免长耗时 commit 与并发 DELETE 的竞态。目录由调用方负责清理。"""
        self._gc_staged()
        staged = self._staged.pop(token, None)
        if staged is None:
            raise ApiError(404, "staging_not_found", "暂存不存在或已被取消/过期，请重新上传")
        return staged

    def _gc_staged(self) -> None:
        now = time.monotonic()
        for t in [t for t, s in self._staged.items() if s.expires_at < now]:
            self.drop(t)

    # ── 导入（排他 + 自动安全备份 + 原子换入 + 失败回滚）────────
    async def commit(self, staged: StagedBackup) -> dict:
        settings = self.settings
        async with self.git.exclusive(settings.maintenance_flag):
            auto = await self.export(settings.backups_dir, prefix="auto-preimport")
            self.rotate("auto-preimport")

            workdir = settings.backups_dir / f".importing-{staged.token}"
            tmp_repo = workdir / "repo"
            try:
                await self.git.clone_bundle(staged.dir / "repo.bundle", tmp_repo)

                ts = time.strftime("%Y%m%d-%H%M%S", time.gmtime())
                old_repo = settings.repo_dir.with_name(settings.repo_dir.name + f".preimport-{ts}")
                settings.repo_dir.rename(old_repo)
                try:
                    tmp_repo.rename(settings.repo_dir)
                except OSError:
                    old_repo.rename(settings.repo_dir)
                    raise ApiError(500, "backup_import_failed", "导入失败，已回滚到原状态") from None
                self.git.reload_process_lock()

                try:
                    self.db.replace_from(staged.dir / "db.sqlite")
                except Exception:
                    # repo 换回 + db 从刚才的自动安全备份恢复
                    failed = settings.repo_dir.with_name(settings.repo_dir.name + f".import-failed-{ts}")
                    settings.repo_dir.rename(failed)
                    old_repo.rename(settings.repo_dir)
                    self.git.reload_process_lock()
                    self._restore_db_from_backup(auto.path)
                    shutil.rmtree(failed, ignore_errors=True)
                    raise ApiError(500, "backup_import_failed", "导入失败，已回滚到原状态") from None

                shutil.rmtree(old_repo, ignore_errors=True)
            finally:
                shutil.rmtree(workdir, ignore_errors=True)

        self.drop(staged.token)
        return {"restored": staged.preview, "safety_backup": auto.name}

    def _restore_db_from_backup(self, tgz: Path) -> None:
        with tempfile.TemporaryDirectory(prefix="kb-restore-") as _td:
            td = Path(_td)
            with tarfile.open(tgz, "r:gz") as tar:
                member = tar.extractfile("db.sqlite")
                assert member is not None
                dst = td / "db.sqlite"
                dst.write_bytes(member.read())
            self.db.replace_from(dst)
