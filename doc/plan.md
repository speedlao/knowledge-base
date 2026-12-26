一个 “知识库”、“笔记”系统

- 多用户
- 以 markdown 文件为主要载体，每一个知识页、笔记或其他都称作<entry>，表现为一个.md文件
- 以文件系统支持数据存储
  - 采用 git repo 进行版本管理
  - 数据目录第一层：用户
  - 第二层起：用户自维护目录
- 前端采用 web，支持 desktop, mobile
- entry 的两种形态：
  - view 形态，前端负责 markdown 渲染
  - edit 形态，纯文本编辑
