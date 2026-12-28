"""kb CLI：create-user / list-users / set-password / serve。"""
from __future__ import annotations

import argparse
import getpass
import sys

from sqlalchemy import select

from .config import Settings
from .db import Database, User
from .errors import ApiError
from .services.users import WELCOME_ENTRY, create_user, set_password, user_dict, write_welcome_file


def _settings(args: argparse.Namespace) -> Settings:
    s = Settings()
    if getattr(args, "data_dir", None):
        s.data_dir = args.data_dir
    if getattr(args, "db_path", None):
        s.db_path = args.db_path
    return s


def _ask_password(pw: str | None, confirm: bool = True) -> str:
    if pw:
        return pw
    pw = getpass.getpass("密码: ")
    if confirm:
        again = getpass.getpass("再次输入: ")
        if pw != again:
            print("两次输入不一致", file=sys.stderr)
            sys.exit(1)
    return pw


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(prog="kb", description="Knowledge Base 管理命令")
    parser.add_argument("--data-dir", type=str, default=None, help="覆盖 KB_DATA_DIR")
    parser.add_argument("--db-path", type=str, default=None, help="覆盖 KB_DB_PATH")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p = sub.add_parser("create-user", help="创建用户")
    p.add_argument("--username", required=True)
    p.add_argument("--password", default=None)
    p.add_argument("--admin", action="store_true")

    sub.add_parser("list-users", help="列出用户")

    p = sub.add_parser("set-password", help="重置密码")
    p.add_argument("--username", required=True)
    p.add_argument("--password", default=None)

    p = sub.add_parser("serve", help="启动服务")
    p.add_argument("--host", default="127.0.0.1")
    p.add_argument("--port", type=int, default=8000)

    p = sub.add_parser("backup", help="全局备份导出/导入")
    bsub = p.add_subparsers(dest="bcmd", required=True)
    bexp = bsub.add_parser("export", help="导出 .kbbackup.tgz（服务运行中亦可）")
    bexp.add_argument("-o", "--out", default=None, help="输出目录，默认 backups 目录")
    bimp = bsub.add_parser("import", help="从备份包全量恢复（须先停止服务）")
    bimp.add_argument("file", help="*.kbbackup.tgz 路径")
    bimp.add_argument("--yes", action="store_true", help="跳过交互确认")

    args = parser.parse_args(argv)
    settings = _settings(args)

    if args.cmd == "serve":
        import uvicorn

        uvicorn.run("backend.main:create_app", factory=True, host=args.host, port=args.port, log_level="info")
        return

    if args.cmd == "backup":
        import asyncio
        import json as _json
        from pathlib import Path

        from .db import Database as _Database
        from .services.backup import BackupService
        from .services.git import GitError, GitService

        git = GitService(settings.repo_dir)
        if args.bcmd == "export":
            out_dir = settings.backups_dir if not args.out else Path(args.out)

            async def _export() -> None:
                svc = BackupService(settings, git, _Database(settings.db_path))
                rec = await svc.export(out_dir)
                print(f"已导出 {rec.path}")
                print(_json.dumps(rec.manifest["counts"], ensure_ascii=False))

            asyncio.run(_export())
            return

        # import：flock 探测——serve 运行中（锁被持有）时拒绝，避免与在线写竞争
        try:
            git.acquire_process_lock()
        except GitError:
            print("服务正在运行，无法导入：请先停止服务，或改用管理界面的备份导入", file=sys.stderr)
            sys.exit(1)
        src = Path(args.file)
        if not src.is_file():
            print(f"文件不存在：{src}", file=sys.stderr)
            sys.exit(1)

        async def _import() -> None:
            svc = BackupService(settings, git, _Database(settings.db_path))
            staged = await svc.stage(src)
            print("即将恢复的备份：")
            print(_json.dumps(staged.preview, ensure_ascii=False, indent=2))
            print("警告：将全量覆盖当前所有内容（repo + 用户/会话），不可撤销")
            if not args.yes:
                answer = input('输入 yes 确认恢复: ')
                if answer != "yes":
                    print("已取消")
                    return
            result = await svc.commit(staged)
            print(f"恢复完成；导入前的自动安全备份：{result['safety_backup']}")

        asyncio.run(_import())
        return

    db = Database(settings.db_path)
    db.create_all()

    if args.cmd == "create-user":
        try:
            with db.session() as s:
                u = create_user(s, settings, args.username, _ask_password(args.password), is_admin=args.admin)
                print(f"已创建用户 {u.username}{'（管理员）' if u.is_admin else ''}")
            rel = write_welcome_file(settings, u.username)
            if rel:
                import asyncio

                from .services.git import GitService

                try:  # 服务进程可能正在提交：尽力而为，失败留未提交态（仍可读）
                    asyncio.run(GitService(settings.repo_dir).commit_paths(u.username, [rel], f"create: {WELCOME_ENTRY}"))
                except Exception as e:  # noqa: BLE001
                    print(f"提示：欢迎条目已写入但 git 提交失败（{e}），下次提交时将入库", file=sys.stderr)
        except ApiError as e:
            print(f"错误：{e.message}", file=sys.stderr)
            sys.exit(1)
    elif args.cmd == "list-users":
        with db.session() as s:
            rows = s.scalars(select(User).order_by(User.username)).all()
            if not rows:
                print("（暂无用户）")
            for u in rows:
                d = user_dict(u)
                flags = []
                if d["is_admin"]:
                    flags.append("admin")
                if not d["is_active"]:
                    flags.append("disabled")
                print(f"{d['username']:24s} {','.join(flags) or '-':16s} {d['created_at']}")
    elif args.cmd == "set-password":
        with db.session() as s:
            u = s.scalar(select(User).where(User.username == args.username))
            if u is None:
                print("用户不存在", file=sys.stderr)
                sys.exit(1)
            try:
                set_password(s, u, _ask_password(args.password))
            except ApiError as e:
                print(f"错误：{e.message}", file=sys.stderr)
                sys.exit(1)
            print(f"已重置 {u.username} 的密码")


if __name__ == "__main__":
    main()
