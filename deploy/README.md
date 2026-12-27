# 部署指南（deploy/）

单容器后端（FastAPI + git + SQLite）+ nginx TLS sidecar。数据全在命名卷 `kb-data`
（`/var/lib/kb`：git repo + SQLite + 备份），主机不需要装 Python/Node。

## 前置条件

- Docker（带 compose v2）；主机其余零依赖
- 对外访问（域名、HTTPS）由你已有的 nginx 等反向代理服务承担；本项目只暴露 http

## 首次部署

### 1. 取代码（用 git，别复制文件夹）

```bash
# 推荐：从 GitHub 仓库 clone（带历史与 tag）
git clone git@github.com:<你的GitHub用户名>/knowledge-base.git && cd knowledge-base && git checkout v1.0.0
# 或：从源服务器直接 clone
git clone <用户>@<源服务器IP>:/<路径>/knowledge-base && cd knowledge-base && git checkout v1.0.0
```

### 2. 基础镜像（国内网络走镜像源预拉 retag）

```bash
for i in node:22-alpine python:3.13-slim nginx:1.27-alpine; do
  docker pull docker.m.daocloud.io/library/$i && docker tag docker.m.daocloud.io/library/$i $i
done
```

（或给 `/etc/docker/daemon.json` 配 `registry-mirrors` 后跳过。）

### 3. 启动 + 自检

```bash
docker compose up -d --build
curl -s http://127.0.0.1:8000/api/health          # {"status":"ok"}
```

创建第一个管理员（容器内 CLI，密码留空则交互式输入）：

```bash
docker compose exec kb kb create-user --username admin --admin
```

## 数据迁移（旧服务器 → 新服务器）

走内置备份体系（`.kbbackup.tgz` = git bundle + SQLite + 校验和），**不要直接拷卷**：

```bash
# 旧服务器导出
docker compose -f deploy/docker-compose.yml exec kb kb backup export -o /tmp
scp /tmp/*.kbbackup.tgz user@新服务器:/tmp/

# 新服务器：全新库没有用户，而导入接口是 admin-only → 先引导出首个管理员
docker compose exec kb kb create-user --username admin --admin
```

然后浏览器登录 → **系统管理 → 备份中心 → 导入**：上传 tgz → 校验预览 → 确认全量覆盖。
导入完成后所有用户、条目、历史原样恢复；iPhone 需重新「添加到主屏幕」（见根 README）。

## 访问入口

| 入口 | 用途 |
| --- | --- |
| `http://<host>:8000` | 日常访问（桌面） |
| 你的反向代理 → `:8000` | 对外 HTTPS（域名、证书、iPhone PWA 安装，参考配置见根 README） |

子路径反向代理部署（`https://域名/kb/`）见根 README 的「子路径部署」一节（`KB_ROOT_PATH`）。

## 升级与回滚

```bash
cd knowledge-base
git fetch && git checkout <目标 tag>      # 如 git checkout v1.0.0
cd deploy && docker compose up -d --build
```

升级前建议在备份中心「立即备份」一份；出问题用备份中心直接恢复。

## 常用运维

```bash
docker compose logs -f kb                 # 后端日志
docker compose exec kb kb backup export -o /var/lib/kb/backups    # 手动备份（-o 为输出目录）
docker volume ls | grep kb-data           # 数据卷
```
