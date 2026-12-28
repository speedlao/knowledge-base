# 设计 v1.1 —— 条目分享与收件箱

> 状态：**设计稿，未实施**。经确认后按 §10 实施。基础架构见 [design.md](./design.md)，
> 鉴权与持久化细节见 [auth-and-persistence.md](./auth-and-persistence.md)。

## 1. 目标与原则

用户（任意登录用户，无需 admin）可以把**自己库里的任意条目**分享给其他用户：

- **文件复制语义**：接收方得到独立副本（独立 blob、独立 git 历史），此后双方各自编辑
  互不影响；系统**不维护任何映射/链接/引用关系**，分享完成即两清。
- **收件箱**：每个用户目录树首层的系统目录，仅用于收纳分享副本。
- **分享对象历史**：记住成功分享过的账户名，下次分享快速选择。

设计公理（贯穿全文的规则来源）：

1. 副本落入接收方库后，它是**接收方的普通内容**——读、编辑、删除、移出收件箱都是
   既有能力，零特判；
2. 收件箱的"系统目录"属性只约束**收件箱本身及其发件人层级**（不许自建/改名/移入），
   不约束其内容的后续命运；
3. 一切路径裁决收敛在 PathGuard + 两个新校验点，不引入第二套路径逻辑。

## 2. 存储设计：物理与虚拟两个世界

```
users/<username>/                       ← 用户库根（git 仓库内）
├── 笔记/a.md                           ← 用户普通内容（现状不变）
└── .kb-inbox/                          ← 收件箱物理目录（用户不可见、不可写）
    └── alice/                          ← 第一层 = 发件人账户名（系统写入专用）
        └── 会议纪要.md                  ← 收到的分享副本
```

| 世界 | 收件箱路径 | 理由 |
| --- | --- | --- |
| 物理（磁盘/git/备份） | `.kb-inbox/<sender>/<name>.md` | 段名以 `.` 开头被 PathGuard 禁止（`pathguard.py:53`）→ 用户任何 API 输入**永远构造不出该路径**；树扫描已跳过 `.` 前缀（`tree.py:30`）→ 现状即隐形 |
| 虚拟（API 树/条目路径） | `收件箱/<sender>/<name>.md` | 仅由 tree 注入与条目端点映射产生 |

**零冲突论证**：用户无法在库根创建名为 `收件箱` 的同名目录与之冲突吗？——不需要禁止：
物理上两者根本不同名，用户自己的 `收件箱/`（若有）是他的普通目录，与系统收件箱并行
存在、互不干扰。虚拟层若因此出现两个 `收件箱` 节点，接受（极小概率，且语义各归其主），
实施时不做处理（见 §11 测试不覆盖此项）。

**单点常量**（`security/pathguard.py` 定义，全端引用）：

```python
INBOX_VIRTUAL = "收件箱"       # 虚拟展示/路径名
INBOX_PHYSICAL = ".kb-inbox"   # 物理目录名（PathGuard 天然禁入）
```

**映射规则**（唯一函数，条目/移动端点复用）：

```python
def inbox_map_read(rel: str) -> str:    # 虚拟 → 物理：仅前缀 "收件箱/" 或 == "收件箱"
def inbox_guard_write(rel: str) -> None # 任何写路径（put/move 目标/create/rename 目标）
                                        # 解析后不得落在物理 .kb-inbox 内 → 403 system_dir_readonly
```

物理路径的直接访问无需处理：`.kb-inbox` 作请求路径段即被 PathGuard 隐藏段规则 422。

## 3. 分享流程与 API

### 3.1 `POST /api/shares`（登录用户）

```
body: { "path": "笔记/会议纪要.md",   // 分享者库内条目（允许源在收件箱内 → 转发）
        "to":   "bob" }               // 接收者账户名

201 → { "to": "bob",
        "path": "收件箱/carol/会议纪要.md",   // 接收者视角虚拟路径（展示用）
        "name": "会议纪要.md",                // 最终文件名（可能已去重）
        "deduped": true }                     // 是否发生重名去重
```

执行序列（服务端）：

1. `resolve_user_path(分享者根, path, entry=True)`——PathGuard 全量校验 + 限定用户根内；
   虚拟 `收件箱/` 前缀先经 `inbox_map_read` 映射（支持转发）。
2. 源文件不存在 → `404 entry_not_found`；读取字节（≤ `KB_MAX_ENTRY_BYTES`，入库时已保证）。
3. 接收者校验（**顺序即优先级**）：
   - `to == 当前用户名`（casefold 比较）→ `422 share_to_self`「不能分享给自己」；
   - 查 `users` 表：不存在**或** `is_active=False` → 统一 `422 recipient_not_found`
     「接收用户不存在或不可用」（不区分两种情形，收窄枚举面，见 §7.2）。
   - ⚠️ **路径名一律取 DB 中的规范 `username`**，绝不用请求体原值拼路径（防大小写
     漂移/注入伪造发件人层级）。
4. 目标：`users/<to>/.kb-inbox/<DB.username of 分享者>/`，`mkdir -p`。
5. **重名处理**：目标已存在 `<stem>.md` 时依次尝试 `<stem> (2).md`、`<stem> (3).md`…
   （GitHub 风格空格+序号；上限 999，超出 `409 too_many_duplicates`）。判定用
   `Path.exists()` 循环探测，与 §3.2 的原子写之间无竞态窗口要求（同名并发分享属
   罕见，最坏情形是序号撞车后被原子写覆盖——可接受，不引入锁）。
6. 原子落盘：复用条目层 `tmp + fsync + os.replace`（`EntryService._atomic_write` 提升
   为共享工具或复制实现）。
7. git 入库：`commit_paths(分享者, [目标rel], "create: 收件箱/<分享者>/<name>.md ← shared by <分享者>")`，
   **commit author = 分享者**（用户决定：接收者的历史树保留来源追溯）；接收者后续
   编辑该副本时 commit 自然转为接收者本人。来源透明化另由 message 后缀承担。
   提交失败不回滚文件（与欢迎条目同策略：留未提交态可读，`logging.warning`）。

   **安全细节（实施中补强）**：收件箱路径的历史查询**禁用 `git log --follow`**——
   git 会把与源文件 100% 相同的复制追认到源路径，从而把分享者的**完整私有历史**泄露给
   接收方；追溯只应到分享 commit 本身。
8. 写分享对象历史（§6）。

无 DB 事务参与内容写入：分享 = 一次文件系统写 + git commit，与条目编辑同一崩溃域模型。

### 3.2 `GET /api/shares/recipients`（登录用户）

返回当前用户的历史分享对象，按最近使用倒序（上限 50）：

```json
{ "recipients": [ { "username": "alice", "last_shared_at": "…", "share_count": 7 } ] }
```

仅作输入辅助（自动补全候选）；**有效性不依赖它**——每次分享仍实时校验接收者。

## 4. 收件箱行为矩阵（裁决收敛点）

所有写路径经 `inbox_guard_write(rel)`（解析虚拟前缀后判断是否落进物理收件箱）：

| 操作 | 源在收件箱内 | 目标在收件箱内 | 裁决 |
| --- | --- | --- | --- |
| 读条目 / 树 / 搜索 / 历史 / 最近删除 | ✔ | — | 正常（副本即用户内容） |
| 编辑（PUT） | ✔ | — | **允许**（需求明确） |
| 删除条目 / 发件人目录 | ✔ | — | **允许**（含整层批量清理） |
| 移入（move/rename 目标） | ✘ | ✔ | **403 system_dir_readonly**（仅收不发；含把条目改名"改近"收件箱） |
| 移入收件箱（move 目标） | — | ✔ | 同上 403 |
| 收件箱内 rename / 收件箱内互移 | ✔ | ✔ | **403**（发件人层级 = 账户名，语义不可篡改） |
| 移出到普通目录（move） | ✔ | ✘ | **允许**（需求明确；git rename 历史随 move 记录） |
| 新建条目 / 目录（PUT/folders） | — | ✔ | **403**（前端也隐藏入口，后端硬拒） |
| 分享转发（源=收件箱副本） | ✔ | — | 允许（复制语义自然延伸） |

实现位置：`EntryService.put/delete/move/create_folder/delete_folder` 入口统一加
`inbox_guard_write`（delete 允许源在收件箱——它是"用户对自己内容的处置"，仅目标侧受限）。
`move` 的双侧检查：src 允许在收件箱，dst 绝不允许；src 在收件箱且 dst 也在（含同目录改名）→ 拒。

## 5. 树注入（TreeService）

`build_tree` 完成普通 walk 后追加：若 `user_root/.kb-inbox` 存在，注入首层节点

```json
{ "name": "收件箱", "path": "收件箱", "type": "dir", "system": "inbox", "children": [
    { "name": "alice", "path": "收件箱/alice", "type": "dir", "children": [ … ] } ] }
```

- `system: "inbox"` 标记驱动前端裁剪（§8）；子树复用同一 walk（发件人目录内的
  重名条目已物理去重，照常展示）。
- 排序：收件箱**置顶**（其余节点 casefold 排序规则不变）。
- 空收件箱不注入节点（未收到过东西就不存在这个目录，树保持现状干净）。
- 虚拟路径深度计入 `max_tree_depth`（`.kb-inbox` 占一层与虚拟首层对等，无额外豁免）。

## 6. 分享对象历史

新表（`db.py`，与 users/sessions 同库）：

```
shared_contacts
  id             INTEGER PK
  sharer_id      INTEGER FK users.id  (index, ondelete=CASCADE)
  recipient      VARCHAR(32)          -- 存 DB 规范账户名
  last_shared_at DATETIME             -- naive UTC
  share_count    INTEGER default 1
  UNIQUE(sharer_id, recipient)
```

分享成功后 upsert（存在 → 更新 `last_shared_at`/`share_count+1`；否则插入）。
删除用户时随 FK 级联清理（与 sessions 同款处置）。备份体系零改动（同库快照整体走）。

## 7. 安全

### 7.1 请求面
分享端点走既有全链防线：cookie 会话（401）→ `X-KB-Client`（CSRF）→ PathGuard →
维护模式冻结（分享属写操作，恢复窗口内 503，合理）。

### 7.2 用户枚举（诚实的权衡）
分享要求输入账户名 → `422 recipient_not_found` 的存在/不存在差异构成**登录用户**的
枚举侧信道。缓解：统一错误文案（不区分停用）、需登录态、内网小规模信任模型可接受；
不做前端实时查重接口（那会把枚举变成无成本轮询）。

### 7.3 内容边界
分享的是 `.md` 文本副本，尺寸天然 ≤ 2MB；内容安全（渲染 sanitize 白名单）与自有条目
同一道闸，无新增面。**分享不构成授权**——接收方拿到的瞬间就是完全所有权。

## 8. 前端交互

- **分享入口**：阅读页工具栏 + 树条目右键菜单「分享」→ 对话框：
  - 接收者输入框（`<input list>` 自动补全 = `GET /api/shares/recipients`，展示
    `username · 最近 x 天前 · N 次`）；
  - 提交 → 成功 toast「已分享给 bob」，失败按 §3.1 错误码出红字；
  - 打开对话框时拉一次历史（React Query 缓存即可）。
- **树的收件箱节点**（`system === "inbox"` 驱动）：
  - 图标 📥（区别于 📄/文件夹），**置顶**；
  - 右键菜单只留「刷新」；无新建条目/新建目录/重命名/删除/移动入口；
  - 发件人子目录：可删除（批量清理），无重命名/新建；
  - 收件箱内条目：右键菜单 = 打开/编辑/删除/移动/分享（**无重命名**），「移动」目标
    选择器排除收件箱子树；
  - 移动对话框目录树隐藏收件箱节点及其子树。
- 条目路径面包屑/编辑器标题照常显示 `收件箱/alice/会议纪要.md`（虚拟路径全链路统一）。

## 9. 兼容与迁移

- 存量用户：无动作（首次收到分享时 `.kb-inbox` 才被创建）。
- 用户已有名为 `收件箱` 的普通目录：允许并存（§2 零冲突论证），升级无检查。
- 备份/导入/最近删除/搜索：全部自然覆盖（副本就是普通内容），**零改动**。
- 旧前端遇新树节点：不识别 `system` 字段仅失去菜单裁剪，后端仍硬拒（部署规范本就不允许错版）。

## 10. 实施清单（待通知后执行）

| # | 变更 | 文件 |
| --- | --- | --- |
| 1 | 常量 + `inbox_map_read` / `inbox_guard_write` | `security/pathguard.py` |
| 2 | `SharedContact` 表 + upsert/查询 | `db.py`，新 `services/shares.py` |
| 3 | 分享服务（校验序列/去重/原子写/commit/历史） | `services/shares.py` |
| 4 | 写路径裁决 + 读路径映射 | `services/entries.py` |
| 5 | 树注入虚拟节点（`system:"inbox"`，置顶） | `services/tree.py` |
| 6 | `POST /api/shares`、`GET /api/shares/recipients` | 新 `api/shares.py` + `main.py` 注册 |
| 7 | 分享对话框 + 树/菜单裁剪 + 移动目标排除 | `features/entry/`、`features/tree/`、`shared/api/api.ts` |
| 8 | 测试（§11）+ 部署冒烟 + 版本号 v1.1.0 | `backend/tests/test_shares.py`、`frontend` 用例、CHANGELOG |

## 11. 验收用例（后端 pytest 为主）

1. 分享成功：接收者树出现 `收件箱/<sharer>/<name>.md`，内容与源一致；分享者改动源，副本不变（独立性）。
2. 接收者不存在 / 已停用 → `422 recipient_not_found`（同文案）；分享给自己 → `422 share_to_self`。
3. 重名：预置同名副本后分享 → 落 `(2)`；再分享 → `(3)`；转发自身收件箱副本可行。
4. 行为矩阵逐格：收件箱内编辑✔删除✔移出✔；新建/改名/移入/内部互移 → 403 `system_dir_readonly`。
5. 物理路径直访（`.kb-inbox/…`）→ PathGuard 422；树 JSON 不泄露物理名。
6. 历史：首分享后 `GET recipients` 含之；二次分享 `share_count=2` 且排序前移；上限 50。
7. git：收件箱分享 commit `author = 分享者`、message 含 `← shared by <分享者>`；接收者编辑后
   最新 commit `author = 接收者`；历史不追认到分享者源文件（无其编辑记录）；移出的 move 产生 rename 历史。
8. 维护模式：`.kb.maintenance` 存在时分享 503。
