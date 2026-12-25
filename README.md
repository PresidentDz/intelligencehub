# 知序 · 团队知识库

参照飞书知识库设计的内网知识库，前后端分离：

| 目录 | 内容 | 技术栈 |
| --- | --- | --- |
| `src/` | 后端 API（只提供 `/api`，不托管页面） | Java 17、Spring Boot 3.4、MySQL 8+ |
| `web/` | 前端单页应用 | Vue 3、Vite、TypeScript、Pinia、Vue Router、Tiptap |
| `sync/` | 本地 Markdown 双向同步客户端 | Node.js、TypeScript |
| `deploy/nginx.conf` | 生产环境示例：nginx 托管前端并反向代理 `/api` | |

## 功能

- **知识空间**：按团队或主题划分空间，每个空间可设为“仅成员可见”或“所有人可阅读”。
- **树形目录**：页面可以无限层级嵌套；侧边栏目录支持新建子页面、删除（连同子页面）、拖拽排序和移动。
- **块编辑器**：输入 `/` 唤出内容块菜单（标题、列表、待办、引用、代码块、分割线、表格、图片），选中文字出现格式工具栏；支持 Markdown 快捷输入，粘贴或拖入图片会自动上传。
- **Mermaid 图表**：语言标记为 `mermaid` 的代码块会直接渲染成流程图/时序图等，编辑时源码与图形同时可见并实时刷新；阅读态只显示图形。图表在浏览器端绘制，存库的仍然是普通代码块。
- **实时协同编辑**：多人同时打开同一页面时，编辑以 ProseMirror 步骤（OT）实时同步：服务端按版本顺序确认步骤，客户端把未确认的本地操作 rebase 到别人的修改之上，不需要刷新或手动合并。阅读者也会实时看到内容与协作者光标；标题/图标单独保存，弱网重连后自动补齐遗漏步骤。
- **自动保存**：协作编辑器在停止输入约 0.5 秒后落库为快照（步骤流之外的外部写入会让打开的页面自动重新加载）。非协作写入仍按 revision 检测并发修改，被别人改过时不会静默覆盖。
- **导入导出**：页面可导出 Markdown、PDF（A4 宽度、单页连续）和 Word（.docx，保留标题、列表、表格、图片、Mermaid 图表）；有子页面时可连同子页面导出 zip。Markdown 文件和文件夹可导入为子页面，@提及 在 Markdown 往返中保留。
- **本地同步与访问令牌**：`sync/` 客户端把空间双向同步为本地 Markdown，支持服务器端移动、本地重命名与冲突副本；访问令牌分读写/只读，只读令牌只能拉取内容。
- **版本历史**：自动版本按编辑时段合并（同一编辑会话不再因多人交替输入而碎片化），并每跨过 1,000 个协作版本生成检查点；命名版本锚定当时的协作版本。预览时可按 Git 风格红/绿高亮差异，也可任选两个版本进行对比；支持预览和恢复。
- **空间成员权限**：管理员（管理成员和设置）、可编辑（增删改页面）、可阅读（查看和评论）三级；系统管理员可以管理所有空间。
- **首页**：显示最近访问和我的收藏；`Ctrl+K` 打开全局搜索，在所有可访问的空间中搜索标题和正文。
- 标题、正文与图片评论，评论回复和点赞；复制页面链接、成员管理（添加账号、停用、重置密码）。

## 开发

需要 JDK 17+、Maven 3.9+、Node.js 20+、MySQL 8+。首次启动时会自动创建 `zhixu_kb` 库、建表并写入演示数据。

```powershell
# 1. 启动后端，默认端口 8765
mvn spring-boot:run

# 2. 另开一个终端启动前端，默认端口 5173，/api 会代理到 8765
cd web
npm install
npm run dev
```

浏览器打开 `http://localhost:5173/wiki`。后端不在 8765 时，在 `web/.env.local` 里设置 `KB_API_TARGET`（参考 `web/.env.example`）。

## 构建与部署

```powershell
mvn clean package                              # 生成 target/knowledge-base-2.0.0.jar
cd web; npm ci; npm run build                  # 生成 web/dist/
```

1. 运行后端：`java -jar target/knowledge-base-2.0.0.jar`。
2. 用 nginx 托管 `web/dist`，并把 `/api/` 转发给后端，参考 `deploy/nginx.conf`。前端和 API 同源，登录 Cookie 保持 `SameSite=Strict`。
3. 如果前端和后端必须部署在不同域名：构建前端时设置 `VITE_API_BASE=https://api.example.com`，并在后端设置 `KB_CORS_ORIGINS=https://kb.example.com`。注意 `SameSite=Strict` 的 Cookie 只能在同站点（同一主域名）下使用。

后端环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `KB_HOST` | `0.0.0.0` | 监听地址；放在 nginx 后面时建议设为 `127.0.0.1` |
| `KB_PORT` | `8765` | 端口 |
| `KB_DB_URL` | `jdbc:mysql://localhost:3306/zhixu_kb?...` | JDBC 地址；库不存在时自动创建；会话时区固定为 UTC，修改地址时请保留 `connectionTimeZone=UTC&forceConnectionTimeZoneToSession=true` |
| `KB_DB_USER` | `root` | 数据库账号 |
| `KB_DB_PASSWORD` | 空 | 数据库密码 |
| `KB_DB_POOL` | `10` | 连接池大小 |
| `KB_UPLOAD_DIR` | `data/uploads` | 上传图片目录 |
| `KB_CORS_ORIGINS` | 空 | 允许跨域访问的前端地址，逗号分隔，同源部署时留空 |

## 接入 Raptor（企业级 AI 诊断平台）运行监控

知识库作为第一个被监控系统接入 Raptor（企业级 AI 诊断平台，`D:\work\git\ai-diagnosis-platform`，默认 `http://localhost:18089`），由 `com.zhixu.kb.aidp` 包实现，**默认关闭**，配置后生效：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `AIDP_ENABLED` | `false` | 是否开启接入；需同时配置 `AIDP_APP_ID` 与 `AIDP_APP_SECRET` |
| `AIDP_BASE_URL` | `http://localhost:18089` | 诊断平台地址 |
| `AIDP_APP_ID` | 空 | 诊断平台「接入方」页创建的 appId（本项目为 `intelligencehub`） |
| `AIDP_APP_SECRET` | 空 | 接入方密钥（只在平台创建/轮换时展示一次） |
| `AIDP_APP_VERSION` | `2.0.0` | 上报的版本号 |
| `AIDP_ENVIRONMENT` | `local` | 环境标识（`local / test / prod`） |
| `AIDP_HEARTBEAT_INTERVAL_MS` | `30000` | 心跳间隔（毫秒） |
| `AIDP_REPORT_ENABLED` | `true` | 是否上报后端异常与用户反馈（心跳不受此开关影响） |

本地开发可直接写在 `config/application.properties`（该目录已 gitignore，不要提交），例如：

```properties
aidp.enabled=true
aidp.base-url=http://localhost:18089
aidp.app-id=intelligencehub
aidp.app-secret=<在诊断平台创建接入方时获得的密钥>
aidp.app-version=2.0.0
aidp.environment=local
```

接入后自动获得三项能力：

- **心跳与健康状态**：每 30 秒向 `POST /api/open/v1/heartbeat` 上报一次；数据库可访问为 `OK`，数据库检查失败为 `DEGRADED`（应用整体停止后平台超过 300 秒显示「离线」）。诊断平台「接入方」页可看到健康状态、版本与实例信息。
- **后端异常自动上报**：`GlobalExceptionHandler` 捕获的未处理异常（HTTP 500）会异步上报为 `HIGH` 问题单，渠道 `auto-exception`，附带完整堆栈附件 `stacktrace-*.txt`。同一指纹（异常类型 + 顶层堆栈 + 归一化消息）10 分钟内只上报一次，每分钟最多 20 条，平台侧以 `sourceKey` 幂等。
- **用户问题反馈**：知识库侧边栏「问题反馈」打开表单（标题、描述、期望结果、实际结果、报错文案、频率、严重程度），提交到 `POST /api/feedback` 后同步创建为诊断平台问题单（渠道 `web-feedback`），返回问题单号。`GET /api/feedback/status` 可查看接入状态与最近一次心跳 / 上报结果。

所有上报都不会阻塞业务请求，也不会抛出异常影响知识库主流程；诊断平台不可达时只记录警告日志。签名算法与开放接口说明见诊断平台 `docs/open-api.md`。

本机开发用的数据库账号密码写在 `config/application.properties`。从项目根目录启动时，Spring Boot 会自动加载这个文件；它已加入 `.gitignore`，不要提交。生产环境请用环境变量传入，并为知识库单独建一个 MySQL 账号，不要用 root：

```sql
CREATE DATABASE zhixu_kb DEFAULT CHARSET utf8mb4;
CREATE USER 'zhixu_kb'@'%' IDENTIFIED BY '强密码';
GRANT ALL PRIVILEGES ON zhixu_kb.* TO 'zhixu_kb'@'%';
```

备份需要两部分：数据库（`mysqldump zhixu_kb`）和上传图片目录（`data/uploads`）。

## 演示账号

首次启动时，如果数据库为空，会创建以下账号和两个示例空间：

| 账号 | 密码 | 系统角色 | 示例空间中的权限 |
| --- | --- | --- | --- |
| `admin` | `admin123` | 系统管理员 | 所有空间的管理员 |
| `editor` | `editor123` | 成员 | 两个空间都可编辑 |
| `reader` | `reader123` | 成员 | 「产品与设计」可阅读；「团队手册」公开可读 |

部署给团队使用前，请修改或停用演示账号，并通过 HTTPS 访问。

## API 概览

所有接口返回 JSON，出错时返回 `{"error": "原因"}`。除 `/api/auth/me`、`/api/auth/login`、`/api/auth/logout` 外都需要登录。

| 接口 | 说明 |
| --- | --- |
| `GET /api/auth/me`、`POST /api/auth/login`、`POST /api/auth/logout` | 会话 |
| `GET /api/auth/users?q=` | 按姓名或账号查找用户（添加成员用） |
| `GET/POST /api/spaces`，`GET/PUT/DELETE /api/spaces/{id}` | 知识空间 |
| `GET /api/spaces/{id}/members`，`PUT/DELETE /api/spaces/{id}/members/{userId}` | 空间成员 |
| `GET/POST /api/spaces/{id}/pages` | 目录树（扁平列表，带 parentId 和 position），新建页面 |
| `GET/PUT/DELETE /api/pages/{id}`，`POST /api/pages/{id}/move` | 页面读取、保存（需带 revision）、删除、移动 |
| `GET /api/pages/{id}/versions[/{vid}]`，`POST .../versions/{vid}/restore` | 版本历史 |
| `GET/POST /api/pages/{id}/comments`，`DELETE /api/comments/{id}` | 评论与回复（`parentId` 表示回复目标，含点赞数与当前用户点赞状态） |
| `PUT/DELETE /api/pages/{id}/like`，`PUT/DELETE /api/comments/{id}/like` | 文章与评论点赞/取消点赞 |
| `PUT/DELETE /api/pages/{id}/favorite` | 收藏 |
| `GET /api/home/recent`、`GET /api/home/favorites`、`GET /api/search?q=` | 首页与搜索 |
| `POST /api/files`，`GET /api/files/{name}` | 图片上传与读取（PNG/JPEG/GIF/WebP，按文件头校验，≤10 MB） |
| `/api/admin/users` | 系统账号管理（仅系统管理员） |

## 安全

- 密码使用 PBKDF2-HMAC-SHA256（24 万次迭代）存储；会话使用 HttpOnly、SameSite=Strict 的 Cookie。
- 所有 SQL 都是参数化查询，搜索时会转义 LIKE 通配符。
- 页面 HTML 在服务端用 Jsoup 白名单清洗；链接只允许 http、https、mailto，图片只允许 http、https 和站内相对地址。
- 每个接口都在服务端校验空间权限，列表、搜索、收藏、最近访问只返回有权访问的页面。
