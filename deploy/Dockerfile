# syntax=docker/dockerfile:1

# ── 前端构建 ────────────────────────────────────────────────
FROM node:22-alpine AS web-build
WORKDIR /web
COPY frontend/package.json frontend/pnpm-lock.yaml ./
RUN corepack enable && pnpm install --frozen-lockfile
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

COPY backend/pyproject.toml backend/uv.lock ./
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
