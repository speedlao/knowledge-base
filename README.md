# Knowledge Base

知识库项目（当前为空框架，未实现业务逻辑）。

## 结构

```
.
├── backend/          # 后端服务（Python 3.13, uv 管理）
│   ├── pyproject.toml
│   ├── src/backend/  # Python 包
│   └── tests/        # 测试
├── frontend/         # Web 前端（React + TS + Vite，规划中）
└── doc/              # plan.md（需求）/ design.md（1.0 设计）
```

## 环境要求

- [uv](https://docs.astral.sh/uv/)（Python 版本由 uv 自动管理，见 `backend/.python-version`）

## 快速开始

```bash
cd backend
uv sync
```
