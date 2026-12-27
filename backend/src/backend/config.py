"""全局配置（env 前缀 KB_）。"""
from __future__ import annotations

from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="KB_", env_file=".env", extra="ignore")

    data_dir: Path = Path("var/data")          # 单个 git repo 根
    db_path: Path = Path("var/kb.db")          # SQLite（repo 外）
    static_dir: Path | None = None             # 前端构建产物目录；为空则不托管 SPA
    root_path: str = ""                        # web_root 前缀（如 /kb），部署在 nginx 子路径代理后时设置

    @field_validator("root_path")
    @classmethod
    def _normalize_root_path(cls, v: str) -> str:
        v = (v or "").strip()
        if v.startswith("//"):
            raise ValueError(f"KB_ROOT_PATH 非法：{v!r}（只能有单个前导斜杠）")
        v = v.rstrip("/")
        if not v:
            return ""
        if not v.startswith("/"):
            v = "/" + v
        segs = v.split("/")[1:]
        if not segs or any(seg == "" or seg in (".", "..") or seg.startswith(".") for seg in segs):
            raise ValueError(f"KB_ROOT_PATH 非法：{v!r}（须为 /seg[/seg…] 形式的绝对路径前缀，段名不得为空或以 '.' 开头）")
        return v

    session_ttl_days: int = 30
    cookie_secure: bool = False                # 生产 https 下置 True
    max_entry_bytes: int = 2 * 1024 * 1024
    max_tree_nodes: int = 5000
    max_tree_depth: int = 12
    search_max_results: int = 200
    search_max_files: int = 5000
    max_backup_bytes: int = 512 * 1024 * 1024  # 导入上传上限
    backup_keep: int = 10                      # 导入前自动安全备份保留份数
    auto_backup_interval_hours: int = 24       # 定时自动备份间隔（小时），0 = 关闭
    auto_backup_keep: int = 10                 # 定时自动备份保留份数

    @property
    def repo_dir(self) -> Path:
        return self.data_dir

    @property
    def users_root(self) -> Path:
        return self.data_dir / "users"

    @property
    def backups_dir(self) -> Path:
        return self.data_dir.parent / "backups"

    @property
    def maintenance_flag(self) -> Path:
        return self.data_dir.parent / ".kb.maintenance"
