# Knowledge Base 单容器镜像：前端构建 → Python 运行时
# 构建：docker build -f deploy/Dockerfile -t knowledge-base .
# （国内网络可为 node/python 基础镜像配置 registry mirror 或预拉取 retag）

# ── 前端构建 ────────────────────────────────────────────────
FROM node:22-alpine AS web-build
WORKDIR /web
COPY frontend/package.json frontend/pnpm-lock.yaml frontend/.npmrc ./
# 固定 pnpm 版本（corepack 默认会拉最新大版本，策略/行为随版本变化）
RUN corepack enable \
    && corepack prepare pnpm@10.34.10 --activate \
    && pnpm install --frozen-lockfile
COPY frontend/ ./
RUN pnpm build

# ── 运行时 ─────────────────────────────────────────────────
FROM python:3.13-slim AS runtime

# git 为 GitService 硬依赖
RUN apt-get update \
    && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/* \
    && useradd -m -d /var/lib/kb -s /usr/sbin/nologin kb

WORKDIR /app
ENV PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1

# 包镜像源（国内直连 pypi 常超时；海外构建可 --build-arg 覆盖为官方源）
ARG PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple
ENV PIP_INDEX_URL=${PIP_INDEX_URL} \
    UV_DEFAULT_INDEX=${PIP_INDEX_URL} \
    UV_INDEX_URL=${PIP_INDEX_URL}

COPY backend/pyproject.toml backend/uv.lock backend/README.md ./
COPY backend/src ./src
RUN pip install uv && uv pip install --system .

COPY --from=web-build /web/dist ./static

ENV KB_DATA_DIR=/var/lib/kb/data \
    KB_DB_PATH=/var/lib/kb/kb.db \
    KB_STATIC_DIR=/app/static
RUN mkdir -p /var/lib/kb && chown -R kb:kb /var/lib/kb
USER kb
VOLUME /var/lib/kb
EXPOSE 8000

CMD ["kb", "serve", "--host", "0.0.0.0", "--port", "8000"]
