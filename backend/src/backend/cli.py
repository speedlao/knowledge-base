"""kb CLI：create-user / list-users / set-password / serve。"""
from __future__ import annotations

import argparse
import getpass
import sys

from sqlalchemy import select

from .config import Settings
from .db import Database, User
from .errors import ApiError
from .services.users import create_user, set_password, user_dict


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

    args = parser.parse_args(argv)
    settings = _settings(args)

    if args.cmd == "serve":
        import uvicorn

        uvicorn.run("backend.main:create_app", factory=True, host=args.host, port=args.port, log_level="info")
        return

    db = Database(settings.db_path)
    db.create_all()

    if args.cmd == "create-user":
        try:
            with db.session() as s:
                u = create_user(s, settings, args.username, _ask_password(args.password), is_admin=args.admin)
                print(f"已创建用户 {u.username}{'（管理员）' if u.is_admin else ''}")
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
