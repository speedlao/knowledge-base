"""全局配置（env 前缀 KB_）。"""
from __future__ import annotations

from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="KB_", env_file=".env", extra="ignore")

    data_dir: Path = Path("var/data")          # 单个 git repo 根
    db_path: Path = Path("var/kb.db")          # SQLite（repo 外）
    static_dir: Path | None = None             # 前端构建产物目录；为空则不托管 SPA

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
