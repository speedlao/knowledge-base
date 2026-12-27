# 部署指南（deploy/）

单容器后端（FastAPI + git + SQLite）+ nginx TLS sidecar。数据全在命名卷 `kb-data`
（`/var/lib/kb`：git repo + SQLite + 备份），主机不需要装 Python/Node。

## 前置条件

- Docker（带 compose v2）；主机其余零依赖
- 想好对外地址：IP 或域名（用于证书 SAN 与 iPhone 访问）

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

### 3. 证书（`certs/` 不进 git，每台机器生成）

```bash
cd deploy
./gen-certs.sh <本机IP或域名>      # CA 十年、服务器证书 820 天（iOS 上限），过期重跑
```

### 4. 启动 + 自检

```bash
docker compose up -d --build
curl -s http://127.0.0.1:8000/api/health          # {"status":"ok"}
curl -sk https://127.0.0.1:8443/api/health        # TLS 入口
```

创建第一个用户（容器内 CLI）：

```bash
docker compose exec kb kb user create admin --admin
```

## 数据迁移（旧服务器 → 新服务器）

走内置备份体系（`.kbbackup.tgz` = git bundle + SQLite + 校验和），**不要直接拷卷**：

```bash
# 旧服务器导出
docker compose -f deploy/docker-compose.yml exec kb kb backup export -o /tmp/kb.kbbackup.tgz
scp /tmp/kb.kbbackup.tgz user@新服务器:/tmp/

# 新服务器：全新库没有用户，而导入接口是 admin-only → 先引导出首个管理员
docker compose exec kb kb user create admin --admin
```

然后浏览器登录 → **系统管理 → 备份中心 → 导入**：上传 tgz → 校验预览 → 确认全量覆盖。
导入完成后所有用户、条目、历史原样恢复；iPhone 需重新「添加到主屏幕」（见根 README）。

## 访问入口

| 入口 | 用途 |
| --- | --- |
| `http://<host>:8000` | 桌面日常（http，无证书警告） |
| `https://<host>:8443` | iPhone / PWA（需先安装信任 CA，见根 README） |
| `http://<host>:8080/kb-root-ca.crt` | iPhone 下载 CA 描述文件 |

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
docker compose exec kb kb backup export -o /tmp/kb.kbbackup.tgz   # 手动备份
docker volume ls | grep kb-data           # 数据卷
```
