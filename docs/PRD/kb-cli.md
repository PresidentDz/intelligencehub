# PRD：知序知识库 CLI（`kb`）

> 项目：知序（团队知识库）　版本：v1　日期：2026-12-14　优先级：P1
> 状态：首版范围为「读 + 写核心」，待确认第 10 节的三项产品选择
> 依据：现有前端与后端 `src/main/java/com/zhixu/kb/` 的接口、权限与数据模型；本 PRD 不修改任何服务端行为

## 1. 背景与目标

### 1.1 背景

知序目前通过浏览器操作知识库。AI 编程助手、自动化脚本和值守工具需要在终端里检索页面、读取正文、创建或更新页面、处理评论，但只能绕到网页，无法稳定地纳入自动化流程。

现有后端已经提供个人访问令牌（PAT）、只读/读写 scope、页面与评论 API，权限仍由空间成员角色和服务端统一校验。本需求增加一个仓库内的 Node CLI，把现有的读 + 写核心能力包装成可被 AI 直接调用的命令，不新建一套知识库服务。

现有资料没有 CLI 专项市场调研数据，因此本文不编造外部基准。成功标准采用可复现的首轮试点指标，并以 7.3 节的验收结果为判断依据。

### 1.2 目标用户

- **主要用户：AI 编程助手**。在用户授权的终端里执行 `kb`，完成搜索、读取、写入和评论操作。
- **次要用户：开发者与值守脚本**。把知识库读写纳入发布、排障或文档同步脚本。
- **约束用户：知识库成员**。CLI 的一切页面与评论操作仍受该成员的空间角色限制；系统管理员沿用现有全局权限。

### 1.3 使用场景

| 场景 | 过程 | 期望结果 |
| --- | --- | --- |
| AI 回答项目问题 | 搜索关键词，读取命中的页面，引用标题与正文 | 不打开浏览器即可获得可追溯的页面内容 |
| AI 更新运行手册 | 读取页面拿到 `revision`，替换正文并写回 | 成功后重新读取可见；并发冲突不会被静默覆盖 |
| 脚本归档讨论 | 创建页面，追加评论，必要时回复和删除自己的评论 | 页面和评论在网页端同样可见，权限与网页一致 |
| 多环境切换 | 用 `--server`、`KB_TOKEN` 或 `--token` 临时覆盖本地配置 | 不修改持久配置即可指向另一个环境或令牌 |
| 自动化失败处理 | 根据退出码和 JSON 错误对象分支处理 | 鉴权、权限、未找到、冲突和网络故障可区分 |

### 1.4 成功标准

| 编号 | 指标 | 目标值 | 口径 |
| --- | --- | --- | --- |
| SC-1 | 核心任务完成率 | 10 个预设 AI 操作任务中 ≥ 9 个无需人工打开网页即可完成 | 任务覆盖搜索、读页、建页、改页、评论增删；按 AC-01～AC-34 的脚本记录统计 |
| SC-2 | 写入可观察率 | 100% | 每个成功的创建、更新、评论新增都在随后一次全新 `get/list` 中可见 |
| SC-3 | 凭据泄露次数 | 0 | 所有成功与失败路径的 stdout、stderr、错误堆栈和临时日志都不含完整 token |
| SC-4 | 错误可路由率 | 100% | 401、403、404、409、400、网络/5xx 分别落入本文定义的退出码，不出现统一返回 1 的情况 |
| SC-5 | AI 试点采纳率 | 首轮 5 名试用者中 ≥ 3 名在 2 周内重复使用 `kb` 完成至少 3 次知识库操作 | 试点反馈与命令调用记录；没有外部市场数据，不作为对外宣传指标 |

## 2. 范围

### 2.1 本轮范围内

- 仓库内 Node CLI：目录 `cli/`，可执行名 `kb`，Node.js 18+，支持 `npm link`。
- 认证：`login`、`whoami`、`logout`。
- 凭据与运行参数：`~/.kb/config.json`、`KB_TOKEN`、`--server`、`--token`、`KB_SERVER`。
- 搜索：全文搜索页面标题和正文。
- 页面：按 key 读取、按空间列出、创建、更新（标题/正文）。
- 评论：列表、新增（含回复）、删除；不编辑评论。
- 所有命令的统一 `--json` 输出、错误对象和退出码。
- `--help` 与子命令帮助。

### 2.2 明确非目标

以下内容本轮不做，CLI 不得通过隐藏参数或“顺手”调用扩大范围：

| 非目标 | 说明 |
| --- | --- |
| 成员管理 | 不管理用户、空间成员、角色、停用账号或密码 |
| 版本历史 | 不列出、创建、命名、比较、恢复页面版本 |
| 回收站 | 不软删除、恢复、彻底删除页面，也不查询回收站 |
| 画板 | 不创建、读取或写入画板及其对象 |
| 附件与图片 | 不处理上传附件、评论图片、页面图片或文件下载 |
| 页面删除与移动 | 不提供页面删除、恢复、移动、排序、收藏、点赞 |
| 评论编辑与互动 | 不编辑评论，不点赞，不添加 @提及、锚点或图片 |
| 空间管理 | 不创建、修改、删除知识空间 |
| 令牌管理 | 不列出或撤销访问令牌；`logout` 默认只清本地凭据（见 Q1） |
| Markdown 转换 | v1 只接收和返回服务端存储的 HTML，不把 Markdown 自动转成 HTML（见 Q2） |
| npm 发布 | 不发布 npm 包；只支持仓库内 `npm link` |
| 离线与同步 | 不做离线缓存、双向 Markdown 同步、后台守护进程 |
| 多用户/多配置切换 | 一次只使用一份当前配置；临时覆盖依赖参数或环境变量 |
| 图形界面与浏览器登录 | 不启动浏览器、不保存网页 Cookie 作为长期凭据 |

## 3. 产品判断与假设

已收到的用户确认：

- **U-01**：首版范围是「读 + 写核心」：搜索、读页面、新建/更新页面、评论增删。
- **U-02**：形态为仓库内 Node CLI，可 `npm link` 安装成 `kb` 命令，不发布 npm 包。

| 编号 | 内容 | 类型 |
| --- | --- | --- |
| A-01 | CLI 与网页使用同一套 API；空间权限、评论作者权限和 HTML 清洗全部由服务端决定，CLI 不复制权限逻辑 | 已核实 |
| A-02 | 演示环境为后端 `http://localhost:8765`、演示账号 `admin/admin123`；生产或其他环境通过 `--server` 指向 | 已核实 |
| A-03 | 页面正文以服务端清洗后的 HTML 存取。`page get` 返回 HTML；`page create/update` 的 `--content` 也是 HTML | 默认口径 |
| A-04 | `page update` 在未给 `--revision` 时自动读取当前 `revision`，再执行写入；显式 `--revision` 用于严格并发控制 | 默认口径（Q3） |
| A-05 | 评论回复使用公开评论键，调用 API 时转换为 `parentPublicId`；调用方不需要知道内部数字评论 ID | 默认口径 |
| A-06 | `login` 创建一个名为 `kb-cli`、scope 为 `write` 的个人访问令牌，因为首版包含写操作 | 默认口径 |
| A-07 | `logout` 清除本地 token，但不声称已撤销服务端令牌；服务端撤销需在网页个人中心完成 | 默认口径（Q1） |
| A-08 | 写命令不自动重试，避免重复创建页面或评论；读命令也不自动重试，避免错误被掩盖 | 默认口径 |
| A-09 | 机器消费者必须使用 `--json`；普通文本输出是给人看的，不承诺字段稳定 | 默认口径 |
| A-10 | 不打印 token，不保存密码或浏览器 Cookie；登录产生的会话 Cookie 只用于创建令牌并立即注销 | 安全约束 |

## 4. 功能清单

优先级含义：P0 为本轮必须交付；P1 为本轮应交付，缺失不阻断只读/写入核心，但必须在交付说明中列明。

| 编号 | 优先级 | 功能（可观察结果） |
| --- | --- | --- |
| F-01 | P0 | 仓库内存在 `cli/`，`cli/package.json` 声明可执行名 `kb`；执行 `cd cli && npm link` 后，终端可直接运行 `kb`，不依赖发布 npm 包 |
| F-02 | P0 | 支持全局 `--server <url>`；服务地址按 `--server` > `KB_SERVER` > 配置文件 > `http://localhost:8765` 解析。`http://host` 与 `http://host/api` 都规范化为同一 API 根地址 |
| F-03 | P0 | 支持 token 覆盖：`--token` > `KB_TOKEN` > `~/.kb/config.json`。覆盖值只对当前进程生效，不写回配置 |
| F-04 | P0 | `kb login` 校验账号密码，创建 write 令牌并保存服务地址与 token；失败时不落盘、不输出 token |
| F-05 | P0 | `kb whoami` 使用当前 token 调用 `/api/auth/me`，返回当前用户；无凭据或 token 失效时给出鉴权错误 |
| F-06 | P1 | `kb logout` 清除本地 token；命令明确提示服务端令牌未撤销，不伪造“已吊销”结果 |
| F-07 | P0 | 凭据写入 `~/.kb/config.json`，目录权限 0700、文件权限 0600；读取时若权限过宽，CLI 自动收紧为 0600，无法收紧则拒绝使用 |
| F-08 | P0 | `kb search <query>` 调用全文搜索，返回最多 50 条标题/正文命中；支持 `--limit` 本地截断；空白查询在本地拒绝 |
| F-09 | P0 | `kb page get <pageKey>` 返回页面标题、正文、`revision`、空间、父页面等详情，且不制造“最近访问”记录 |
| F-10 | P0 | `kb page list --space <spaceKey>` 返回空间内未删除页面的扁平列表，含 `publicId`、`parentId`、`title`、`position` |
| F-11 | P0 | `kb page create --space <spaceKey> --title <title>` 创建页面；支持 `--parent <pageKey>` 和空正文；成功后返回内部 `id` 与公开 `publicId` |
| F-12 | P0 | `kb page update <pageKey>` 支持只改标题、只改正文或同时修改；未提供字段必须保留原值；成功后 `revision` 增加，冲突返回 409 |
| F-13 | P0 | `kb comment list <pageKey>` 返回根评论及嵌套回复，包含公开评论键、作者、正文、时间、父评论与点赞计数字段 |
| F-14 | P0 | `kb comment add <pageKey> --body <text>` 新增评论；`--reply-to <commentKey>` 新增回复；空正文在本地拒绝 |
| F-15 | P0 | `kb comment delete <commentKey>` 删除指定评论；不弹交互确认；权限不足返回 403 |
| F-16 | P0 | 所有业务命令支持全局 `--json`。成功时 stdout 只有一个 JSON 对象 `{"ok":true,"data":...}`；失败时 stderr 只有一个 JSON 错误对象，stdout 为空；`help` 固定输出纯文本 |
| F-17 | P0 | 参数错误、鉴权失败、权限不足、资源不存在、版本冲突、服务端输入错误、网络/5xx 分别映射到固定退出码和错误码，输出包含 `code`、`message`、`status` |
| F-18 | P0 | `kb --help`、`kb help`、`kb <command> --help` 在不读取凭据、不访问网络的情况下列出用法、参数与示例，退出码为 0 |
| F-19 | P1 | `page create/update` 支持 `--content-file <path>`，以 UTF-8 读取 HTML；与 `--content` 互斥，文件不存在时本地报错且不发请求 |
| F-20 | P1 | `search` 支持 `--limit <1..50>`，默认 20；值超出范围时本地报错 |
| F-21 | P1 | HTTP 请求 30 秒超时；网络失败、5xx、非 JSON 响应统一返回网络/服务错误，不输出服务端堆栈或请求头 |
| F-22 | P0 | 除 `login` 的密码提示外，所有命令在 stdin 关闭时也可完成，不等待确认；`page update`、`comment delete` 不弹交互确认 |
| F-23 | P0 | 成功的创建、更新、评论新增在随后一次全新 `page get/list` 或 `comment list` 中可观察；CLI 不返回仅本地缓存的结果 |

## 5. 命令规格

### 5.1 全局约定

```text
kb [全局选项] <命令> [参数]
```

全局选项可放在子命令前或后：

| 选项 | 默认值 | 说明 |
| --- | --- | --- |
| `--server <url>` | `KB_SERVER` > 配置 > `http://localhost:8765` | 知识库服务根地址；自动去掉尾部 `/`，接受带或不带 `/api` |
| `--token <token>` | `KB_TOKEN` > 配置 | 本次进程使用的 PAT；不写回配置 |
| `--json` | 关闭 | 机器可读输出；成功写 stdout，错误写 stderr |
| `--help`, `-h` | — | 打印当前命令帮助并退出 0 |

所有 API 请求（`login` 的登录与令牌创建除外）使用：

```http
Authorization: Bearer <token>
Content-Type: application/json
```

`login` 使用登录响应的 `kb_session` Cookie 创建令牌，然后调用一次 `/api/auth/logout` 结束该会话；Cookie 不落盘。

### 5.2 命令表

| 命令 | 用途 | 参数与默认值 | 成功输出（`--json` 的 `data` 关键字段） | 失败输出 / 退出码 | 对应 API |
| --- | --- | --- | --- | --- | --- |
| `kb login` | 用账号密码换取 write PAT 并保存 | `--server <url>`；`--username <name>` 必填；`--password <pwd>` 可选；否则读 `KB_PASSWORD`，再否则交互式隐藏输入 | `{user, server, stored:true}`；不含 token | 401→2；写配置失败→1；参数错误→1 | `POST /api/auth/login`、`POST /api/tokens`、`POST /api/auth/logout` |
| `kb whoami` | 验证当前凭据并显示用户 | 无业务参数 | `{user, server}` | 无凭据/401→2；网络/5xx→6 | `GET /api/auth/me` |
| `kb logout` | 清除本地 token | 无业务参数 | `{server, stored:false, revokedOnServer:false}` | 配置文件不可写→1 | 无（默认 Q1-A） |
| `kb search <query>` | 搜索标题和正文 | `query` 必填且去空白后非空；`--limit <n>` 默认 20，范围 1..50 | `{results:[{id,publicId,title,icon,updatedAt,updatedBy,spaceId,spaceName,spaceIcon,excerpt}]}` | 空白 query/limit 越界→1；401→2；网络/5xx→6 | `GET /api/search?q=<query>` |
| `kb page get <pageKey>` | 读取页面详情 | `pageKey` 为公开 page key 或数字 ID | `{page:{id,publicId,spaceId,spacePublicId,parentId,title,icon,content,revision,createdAt,updatedAt,createdBy,updatedBy,spaceName,spaceIcon,ancestors,myRole,...}}` | 404→4；403→3；401→2；网络/5xx→6 | `GET /api/pages/by-key/{pageKey}?sync=true` |
| `kb page list --space <spaceKey>` | 列出空间页面 | `--space` 必填，接受空间公开 key 或数字 ID | `{pages:[{id,publicId,parentId,title,icon,position}]}`，服务端顺序 | 404/403/401 分别 4/3/2；网络/5xx→6 | `GET /api/spaces/{spaceKey}/pages` |
| `kb page create` | 新建页面 | `--space` 必填；`--title` 必填且去空白后非空；`--parent <pageKey>` 可选；`--content <html>` 默认空串；`--content-file <path>` 与 `--content` 互斥 | `{id,publicId}` | 本地参数错误→1；400→7；403→3；404→4；401→2 | `POST /api/spaces/{spaceKey}/pages` |
| `kb page update <pageKey>` | 更新标题/正文 | 至少给 `--title` 或 `--content`/`--content-file`；`--revision <n>` 可选；未给字段用当前页值补齐 | `{revision,updatedAt,title,icon,content}`（服务端清洗后的 HTML） | 409→5；400→7；403→3；404→4；401→2 | `GET /api/pages/by-key/{pageKey}?sync=true`，然后 `PUT /api/pages/{id}` |
| `kb comment list <pageKey>` | 列出评论线程 | `pageKey` 必填 | `{comments:[...],engagementVersion,likeCount,likedByMe,likers}`；每条含 `id,publicId,parentId,body,author,createdAt,replies,...` | 404→4；403→3；401→2 | `GET /api/pages/{pageKey}/comments` |
| `kb comment add <pageKey>` | 新增评论或回复 | `--body <text>` 必填且去空白后非空；`--reply-to <commentKey>` 可选 | `{ok:true,publicId}` | 本地空正文→1；400→7；403→3；404→4；401→2 | `POST /api/pages/{pageKey}/comments` |
| `kb comment delete <commentKey>` | 删除评论 | `commentKey` 为公开评论键；不提示确认 | `{ok:true}` | 403→3；404→4；401→2 | `DELETE /api/comments/{commentKey}` |
| `kb help [command]` | 帮助 | 无 | 纯文本帮助；不使用 `--json` 信封 | 未知 command→1；本身退出 0 | 无 |

### 5.3 全局参数解析细节

1. `--server` 规范化：
   - `http://localhost:8765` → 请求根 `http://localhost:8765/api`
   - `http://localhost:8765/` → 同上
   - `http://localhost:8765/api` → 同上，不生成 `/api/api`
   - 缺失协议时按参数错误处理，不自行猜测 `https`。
2. `--limit` 只接受十进制整数；`0`、负数、`>50`、非整数均为参数错误。
3. `--revision` 只接受非负整数；缺失时自动读取，显式 `0` 合法。
4. `--content-file` 以 UTF-8 读取；读取失败、空路径、同时提供 `--content` 均本地失败，退出 1。
5. 未识别的选项、缺少必填值、同一选项重复给出时按参数错误退出 1。
6. 命令本身区分大小写；空间 key、页面 key、评论 key 原样传给服务端，不做猜测性改写。

### 5.4 `page update` 的合并与并发语义

该规则是为了避免现有 API 的一个陷阱：`PUT /api/pages/{id}` 若请求体缺少 `content`，会把正文写成空串；而 `title`、`icon` 缺失则会保留。

1. CLI 先用 `GET /api/pages/by-key/{pageKey}?sync=true` 读取当前页面。
2. 请求体中的 `title`、`content` 以用户显式提供的值为准；用户未提供的那一项使用刚读取到的当前值。`icon` 不在 CLI 范围，请求中省略，由服务端保留。
3. `--revision` 显式给出时使用该值；未给出时使用第 1 步读取到的 `revision`。
4. 请求体始终包含：

```json
{
  "title": "合并后的标题",
  "content": "<p>合并后的 HTML</p>",
  "revision": 42,
  "echoContent": true
}
```

5. 服务端返回 409 时，CLI 不重试，退出 5；调用方可重新执行 `page get` 后决定是否重试。
6. 服务端会清洗 HTML。CLI 不承诺“写入内容与 get 内容逐字节相同”，只承诺 `page get` 返回服务端实际存储的清洗后内容。

### 5.5 `page create` 的父页面解析

服务端创建接口接收数字 `parentId`，不接受父页面公开 key。因此：

1. 给了 `--parent <pageKey>` 时，CLI 先 `GET /api/pages/by-key/{pageKey}?sync=true`，取 `page.id`。
2. 请求体使用 `{"parentId": <number>, "title": "...", "content": "<html>"}`。
3. 父页面不属于目标空间时由服务端返回 400，CLI 退出 7。
4. 未给 `--parent` 时，请求体不传 `parentId`，页面创建在空间根目录。

### 5.6 `comment add` 的回复解析

1. 给了 `--reply-to <commentKey>` 时，请求体使用 `{"body":"...", "parentPublicId":"<commentKey>"}`。服务端支持该字段并解析公开评论键。
2. 未给 `--reply-to` 时，只传 `body`。
3. CLI 不发送 `images`、`mentions`、`anchor` 字段；这些能力不在本轮范围。
4. 所有成功新增的评论，作者与权限由服务端根据当前 token 决定，CLI 不接受“以别人身份评论”的参数。

## 6. 输出契约

### 6.1 JSON 成功信封

所有使用 `--json` 的业务命令成功时，stdout 只有一个 JSON 对象，末尾一个换行，不混入提示、进度、颜色或表格：

```json
{
  "ok": true,
  "data": {}
}
```

各命令的 `data` 结构按 5.2 节；其中 `page get`、`page list`、`search`、`comment list` 保留服务端返回的字段名，不把 `publicId` 改名为 `key`，不把 `parentId` 改名为 `parent`。

### 6.2 JSON 错误信封

失败时 stdout 为空，stderr 只有一个 JSON 对象：

```json
{
  "ok": false,
  "error": {
    "code": "CONFLICT",
    "message": "页面已被其他人修改，请刷新后再编辑",
    "status": 409
  }
}
```

- `message` 优先使用服务端 JSON 的 `error` 字段；本地错误使用可操作的中文描述。
- `status` 是 HTTP 状态码；本地参数错误、网络错误用 `0`。
- 不输出 token、Authorization 头、Cookie、密码或请求堆栈。

### 6.3 普通文本输出

普通模式只要求人类可读，不承诺稳定；AI 与脚本必须使用 `--json`。建议格式：

| 命令 | 示例 |
| --- | --- |
| `login` | `已登录 admin（张小龙），配置已保存到 ~/.kb/config.json` |
| `whoami` | `admin	张小龙	admin	http://localhost:8765` |
| `logout` | `已清除本地凭据；服务端令牌未撤销` |
| `search` | 每条结果一行：`<publicId>	<title>	<spaceName>	<excerpt>` |
| `page get` | 先打印 `publicId`、标题、空间、`revision`、更新时间，空行后打印 HTML 正文 |
| `page list` | 每条一行：`<publicId>	<parentId>	<title>	<position>` |
| `page create` | `已创建页面 <publicId>` |
| `page update` | `已更新页面 <publicId>，revision=<n>` |
| `comment list` | 根评论与回复按缩进显示作者、时间和正文 |
| `comment add` | `已创建评论 <publicId>` |
| `comment delete` | `已删除评论 <commentKey>` |

### 6.4 退出码与错误码

| 退出码 | `error.code` | 触发条件 | 示例 |
| --- | --- | --- | --- |
| 0 | — | 成功，包括 `--help` | `kb page get <key> --json` |
| 1 | `USAGE` | 本地参数、必填项、互斥项、文件读取、配置写入/权限错误 | 空搜索词、缺 `--space`、同时给 `--content` 与 `--content-file` |
| 2 | `AUTH` | 无凭据、token 无效/过期/已撤销、登录密码错误（HTTP 401） | `whoami` 时配置不存在 |
| 3 | `FORBIDDEN` | 有凭据但空间角色不足，或只读 token 执行写操作（HTTP 403） | reader 删除他人评论 |
| 4 | `NOT_FOUND` | 页面、空间或评论不存在（HTTP 404） | 不存在或已删除的 page key |
| 5 | `CONFLICT` | 页面 `revision` 过期（HTTP 409） | 用旧 revision 更新页面 |
| 6 | `NETWORK` | 连接失败、超时、5xx、响应不是 JSON、非 2xx 且无法归类 | 后端未启动、30 秒超时 |
| 7 | `BAD_REQUEST` | 服务端拒绝请求参数（HTTP 400） | 父页面不在目标空间、评论回复目标无效 |

其他未列出的 HTTP 状态归入退出码 6，`status` 保留原始值。CLI 不把 400 当作网络错误，也不把 409 自动重试成成功。

## 7. 认证与凭据

### 7.1 登录流程

1. 解析服务地址，校验用户名非空。
2. 密码读取顺序：`--password` > `KB_PASSWORD` > 交互式隐藏输入。使用 `--password` 时密码可能出现在进程列表中，帮助文本提示优先用 `KB_PASSWORD` 或交互输入。
3. `POST /api/auth/login`，请求体 `{"username":"...","password":"..."}`。
4. 从响应头读取 `Set-Cookie` 中的 `kb_session`；没有该 Cookie 视为服务响应异常，退出 6，不写配置。
5. 使用该 Cookie 调用 `POST /api/tokens`，请求体 `{"name":"kb-cli","scope":"write"}`；响应必须含 64 位十六进制 token。
6. 使用该 Cookie 调用 `POST /api/auth/logout` 结束登录会话；此步骤失败不撤销已创建的 token，但必须在清理后返回错误，不能输出 token。
7. 以原子方式写入 `~/.kb/config.json`，内容至少包含：

```json
{
  "server": "http://localhost:8765",
  "token": "<64 hex characters>"
}
```

8. 不保存密码、用户名、Cookie、token 哈希或请求头。

### 7.2 token 文件与权限

- 路径固定为 `~/.kb/config.json`（用当前用户 home 展开 `~`）。
- 创建目录时使用 0700；创建或重写文件时使用 0600。
- 写入采用同目录临时文件 + `rename`，避免中断后留下半截 JSON；临时文件同样 0600。
- 读取到含 token 的配置但权限不是 0600 时，CLI 先自动 `chmod 0600`；无法修改则退出 1，不发请求。
- JSON 损坏、token 字段不是 64 位十六进制、server 字段不是合法 URL 时，视为本地配置错误，退出 1，并避免输出文件内容。
- `logout` 删除 token 字段；文件仍有 `server` 时保留文件并保持 0600。若配置只剩空对象，可删除文件。
- `KB_TOKEN` 或 `--token` 生效时不要求配置文件存在；此时配置写入不属于该命令的职责。

### 7.3 不得泄露 token 的硬性检查

以下位置都不得出现完整 token：

- stdout、stderr、`--json` 成功/失败对象；
- 帮助、错误消息、HTTP 请求日志、调试日志；
- 异常堆栈、临时文件、测试快照。

允许在测试中由测试程序直接读取配置文件取得 token 用于断言，但 CLI 本身不得打印它。

## 8. 页面与评论行为

### 8.1 搜索

- 查询词原样传给 `GET /api/search?q=`，由服务端做 trim、截断到 100 字并限定在可访问空间。
- 空查询、纯空白查询本地退出 1，不发送请求。
- 默认显示/返回前 20 条；`--limit` 可调到 1..50。服务端最多返回 50 条，CLI 不做分页拼接。
- 结果为 `results` 数组；没有命中是成功，`results: []`，退出 0。

### 8.2 页面读取与列表

- `page get` 必须带 `sync=true`，避免 CLI 读取污染网页“最近访问”。
- `page get` 原样返回 `page.content` 的 HTML，不转 Markdown、不截断正文。
- `page list` 使用空间页面列表接口，是扁平列表，不构造树；`parentId` 与 `position` 足够调用方自行组装。
- `page list` 不返回正文，不能替代 `page get`。

### 8.3 页面创建

- `--title` 必填；服务端允许空标题，但 CLI 不接受空标题，避免 AI 产生大量无法检索的页面。
- 未给 `--content` 或 `--content-file` 时正文为空串。
- `--content-file` 读取失败不发送请求。
- 成功创建后只保证返回 `id` 和 `publicId`；调用方需再 `page get` 获取清洗后的正文。
- 页面创建需要空间 editor 或 admin；reader 返回 403。

### 8.4 页面更新

- 只改标题不清空正文；只改正文不覆盖标题，具体合并规则见 5.4。
- `--title ""` 是显式清空标题，允许；未提供 `--title` 才表示保留。
- `--content ""` 是显式清空正文，允许；未提供 `--content`/`--content-file` 才表示保留。
- 不传 `icon`，服务端保留原图标。
- 成功后 `revision` 必须比更新前大 1；并发冲突不重试、不覆盖。

### 8.5 评论

- `comment list` 返回服务端组装好的根评论与 `replies` 嵌套结构；CLI 不再重排线程。
- `comment add` 的正文去前后空白；只有空白正文时本地失败。正文长度上限由服务端校验（当前 3000 字）。
- `--reply-to` 直接作为 `parentPublicId` 发送；回复不存在的评论返回 404/400，CLI 按服务端状态映射。
- `comment delete` 不读取评论、不弹确认，直接按公开评论键删除。
- 删除自己的评论需要该空间 reader 权限；删除他人评论需要空间 admin 或系统管理员，最终由服务端判定。

## 9. 实现约束

| 编号 | 约束 |
| --- | --- |
| C-01 | Node.js 18+；使用内置 `fetch`、`node:fs/promises`、`node:os`、`node:path`、`node:readline` 等，不新增运行时依赖 |
| C-02 | 代码放在仓库 `cli/`；`cli/package.json` 声明 `"bin": {"kb": "./bin/kb.js"}`、`"engines": {"node": ">=18"}` 和 `"private": true` |
| C-03 | 安装方式为 `cd cli && npm link`；不发布 npm 包，不要求全局安装第三方工具 |
| C-04 | CLI 只调用现有 `/api`，不直连 MySQL，不读取服务端源码之外的业务数据 |
| C-05 | 不修改服务端 Controller、数据库 schema、前端代码；服务端行为与网页共用 |
| C-06 | 所有 HTTP 请求使用 30 秒超时；不自动重试写操作 |
| C-07 | HTML 原样传输，不做本地转义、格式化或 Markdown 转换；由服务端清洗 |
| C-08 | 帮助文本不得要求读取 token；`--help` 和未知命令的用法错误都不得发起网络请求 |
| C-09 | 测试可用 `node:test` 与本地 HTTP stub；不得把真实 token 写入测试快照或提交物 |
| C-10 | 跨平台优先支持 POSIX 权限语义；在权限位不生效的平台上，仍创建 0600 请求并在无法保证时明确提示限制 |

建议目录（实现可调整内部文件，但入口与可执行名不可变）：

```text
cli/
  package.json
  bin/kb.js
  src/
    args.js
    config.js
    http.js
    commands/
      auth.js
      pages.js
      comments.js
      search.js
  test/
```

## 10. 待用户决定事项

以下三项会改变行为或范围；本文 AC 暂按每项的“建议 A”编写。用户改变选择时，需同步修改对应功能与 AC，不由实现者自行决定。

| 编号 | 问题 | 选项 | 建议与影响 |
| --- | --- | --- | --- |
| Q1 | `logout` 是否要同时撤销服务端 token？现有 API 只允许网页会话管理令牌，PAT 本身不能撤销自己 | A. 只清本地凭据，网页个人中心撤销服务端令牌；B. 额外保存网页会话 Cookie，logout 时尝试服务端撤销；C. logout 时重新提示密码，建立临时会话后撤销 token | 建议 A（v1 范围最小、无额外长期凭据）；代价是本地退出后旧 token 仍有效。选 B 会多保存一个高价值凭据；选 C 增加交互和“当前 token 对应哪条记录”的识别逻辑 |
| Q2 | `--content` 接受 HTML 还是 Markdown？ | A. 只接受 HTML，读取也返回 HTML；B. 接受 Markdown，并在 CLI 或服务端转换 | 建议 A（服务端现有存储就是清洗后的 HTML，零新增依赖、无格式歧义）；选 B 会扩大范围，并需要可靠的 Markdown→HTML 转换与往返测试 |
| Q3 | `page update` 的 revision 是否必须显式提供？ | A. 未提供时自动读取当前 revision；B. 必须提供 `--revision`，缺失即本地报错 | 建议 A（AI 少一次手工取版本，竞态由服务端 409 兜底）；选 B 更严格，但每个更新都要先 `page get` 并复制 revision，自动化更繁琐 |

## 11. 验收标准

所有 AC 都在现有仓库与服务上执行；`KB=http://localhost:8765`，使用演示账号 `admin/admin123` 或权限明确的其他账号。涉及 token 的断言由测试程序读取 `~/.kb/config.json`，不得让 CLI 打印 token。

### 11.1 安装、帮助与解析

| 编号 | 对应功能 | 前置条件与操作 | 预期可观察结果 |
| --- | --- | --- | --- |
| AC-01 | F-01、F-18 | 在 `cli/` 执行 `npm link`；另开终端执行 `kb --help`，再执行 `kb help page` | 两条命令退出 0；输出包含 `login`、`whoami`、`search`、`page get/list/create/update`、`comment list/add/delete`、全局选项和服务地址说明；不读取 token、不请求后端 |
| AC-02 | F-18 | 执行 `kb page --help`、`kb comment add --help`、`kb help unknown` | 前两条退出 0 并显示子命令参数；未知命令退出 1，stderr 有 `USAGE`，stdout 无 JSON 成功对象 |
| AC-03 | F-02、F-21 | 用 `--server http://127.0.0.1:9 --json kb whoami` 指向未监听端口 | 退出 6；stderr JSON 为 `ok:false`、`error.code:"NETWORK"`、`status:0` 或连接错误对应状态；不输出堆栈 |
| AC-04 | F-17 | 执行 `kb page update <pageKey> --json`，不提供标题/正文；以及 `kb search "   " --json` | 均退出 1，`error.code:"USAGE"`；不发出 PUT/搜索请求；页面 revision 与正文不变 |

### 11.2 登录、凭据与覆盖

| 编号 | 对应功能 | 前置条件与操作 | 预期可观察结果 |
| --- | --- | --- | --- |
| AC-05 | F-04、F-07 | 删除或移走 `~/.kb/config.json`；执行 `KB_PASSWORD=admin123 kb login --server http://localhost:8765 --username admin --json`，捕获 stdout/stderr | 退出 0；stdout 解析为 `{ok:true,data:{user:{username:"admin"},server,stored:true}}`；配置存在、mode 为 600、token 为 64 位十六进制；从配置取 token，确认 stdout/stderr 均不含该字符串 |
| AC-06 | F-04、F-07、F-17 | 先保留一份已有配置的备份；执行 `KB_PASSWORD=wrong kb login --server http://localhost:8765 --username admin --json` | 退出 2；`error.code:"AUTH"`；配置内容与操作前逐字节相同；不存在配置时失败后仍不存在；输出无密码、无 token |
| AC-07 | F-03、F-05 | 从配置读取 token T1；另在网页个人中心创建 write token T2（不打印）；把配置 token 改为无效值，执行 `KB_TOKEN=$T2 kb whoami --json`；再以 `KB_TOKEN=invalid kb whoami --token "$T2" --json` | 两条均退出 0，返回 admin 用户；说明 `KB_TOKEN` 覆盖配置、`--token` 覆盖 `KB_TOKEN`；配置 token 未被改写 |
| AC-08 | F-02 | 临时把配置 server 设为 `http://127.0.0.1:9`；执行 `KB_SERVER=http://localhost:8765 kb whoami --json`；再执行 `KB_SERVER=http://127.0.0.1:9 kb whoami --server http://localhost:8765 --json` | 两条均退出 0；证明环境变量覆盖配置、命令行覆盖环境变量；配置文件仍保持原 server |
| AC-09 | F-05、F-16 | 在有有效凭据时执行 `kb whoami --json`；再删除配置与 `KB_TOKEN` 执行 `kb whoami --json` | 第一次退出 0，`data.user.username` 为 `admin`；第二次退出 2，`error.code:"AUTH"`；两次 stdout/stderr 均不含 token |
| AC-10 | F-06、F-07 | 从配置读取 token T；执行 `kb logout --json`；检查配置并执行 `kb whoami --json`，再执行 `kb whoami --token "$T" --json` | logout 退出 0，`data.revokedOnServer:false`；配置无 `token` 字段且 mode 仍为 600；默认 `whoami` 退出 2；旧 token 仍能 whoami 成功（与默认 Q1-A 一致）；所有输出不含 T |
| AC-11 | F-07 | 将 `~/.kb/config.json` 权限改为 644；执行 `kb whoami --json`；检查权限 | 命令退出 0；文件权限被收紧为 600；若环境无法 chmod，命令退出 1 并给出 `USAGE`，不发起网络请求 |

### 11.3 搜索

| 编号 | 对应功能 | 前置条件与操作 | 预期可观察结果 |
| --- | --- | --- | --- |
| AC-12 | F-08、F-11、F-16 | 登录后创建标题为 `CLI-SEARCH-<时间戳>` 的页面；执行 `kb search "CLI-SEARCH-<时间戳>" --json`，把 stdout 交给 `JSON.parse` | 退出 0；stdout 是单个 JSON 对象；`ok:true`；`data.results` 含刚创建的页面；每条至少含 `publicId`、`title`、`spaceName`、`excerpt`；stderr 为空；无 token、提示语或 ANSI 颜色 |
| AC-13 | F-08、F-17 | 执行 `kb search "   " --json`，后端保持运行 | 退出 1；`error.code:"USAGE"`；不返回 `results` 数组；后端访问日志没有该请求 |
| AC-14 | F-08、F-20 | 先创建/找到至少 2 条可命中的页面，执行 `kb search "页面" --limit 1 --json`；再执行 `--limit 0`、`--limit 51` | 第一条退出 0 且 `results.length <= 1`；后两条退出 1、`error.code:"USAGE"`，不发搜索请求 |

### 11.4 页面读取与列表

| 编号 | 对应功能 | 前置条件与操作 | 预期可观察结果 |
| --- | --- | --- | --- |
| AC-15 | F-09 | 对已知可读页面执行 `kb page get <pagePublicId> --json`；再对不存在 key 执行同一命令 | 第一次退出 0；`data.page.publicId`、`title`、`content`、`revision`、`spaceName` 存在；第二次退出 4，`error.code:"NOT_FOUND"` |
| AC-16 | F-09 | 在网页查看某页面“最近访问”时间；执行 `kb page get <pagePublicId> --json` 后刷新首页 | 页面内容正确返回；该页面的“最近访问”时间不因 CLI 读取而更新（`sync=true` 生效） |
| AC-17 | F-10 | 对演示空间执行 `kb page list --space 4 --json` | 退出 0；`data.pages` 为数组；每项含 `id`、`publicId`、`parentId`、`title`、`position`；顺序与服务端 `position,id` 一致；不含正文 |
| AC-18 | F-10、F-17 | 对不存在空间键执行 `kb page list --space no-such-space --json` | 退出 4；`error.code:"NOT_FOUND"`；stdout 为空 |

### 11.5 页面创建与更新

| 编号 | 对应功能 | 前置条件与操作 | 预期可观察结果 |
| --- | --- | --- | --- |
| AC-19 | F-11、F-23 | 执行 `kb page create --space 4 --title "CLI-验收-<时间戳>" --content "<p>alpha</p>" --json`，取返回 `publicId`；再执行 `kb page get <publicId> --json`，并在网页空间树中查找 | 创建退出 0，`data.id` 为数字、`data.publicId` 非空；get 返回相同标题、`content` 含 `alpha`、`revision` 为服务端新建初始值（当前实测为 1）；网页/搜索能观察到该页面 |
| AC-20 | F-11、F-23 | 先创建一个父页面，取其 `publicId`；执行 `kb page create --space 4 --parent <parentPublicId> --title "CLI-子页" --json`；再 `page get` 子页 | 创建成功；子页 `data.page.parentId` 等于父页内部 `id`；父页不在目标空间时同类命令退出 7 且不创建页面 |
| AC-21 | F-11、F-19 | 写临时文件 `content.html`（内容 `<p>from-file</p>`）；执行 `kb page create --space 4 --title file-page --content-file content.html --json`；另执行不存在的文件路径 | 第一条退出 0，随后 get 的正文含 `from-file`；不存在的文件退出 1、`USAGE`，不创建页面；同时给 `--content` 与 `--content-file` 也退出 1 |
| AC-22 | F-12、F-23 | 创建页面，正文 `<p>keep-body</p>`；执行 `kb page update <publicId> --title "新标题" --json`；再 get | 更新退出 0；`data.title` 为“新标题”；get 标题已变、正文仍含 `keep-body`、`revision` 从新建初始值增加 1（当前实测 1→2） |
| AC-23 | F-12、F-23 | 对上一步页面执行 `kb page update <publicId> --content "<p>new-body</p>" --json`；再 get | 更新退出 0；get 标题仍为“新标题”、正文含 `new-body`、`revision` 再增 1 |
| AC-24 | F-12、F-17 | 读取页面得到 revision R；执行 `kb page update <publicId> --title "first" --revision R --json`；再以同一 R 执行 `--title "second"` | 第一次退出 0；第二次退出 5、`error.code:"CONFLICT"`、`status:409`；get 标题仍为 `first`，未被 `second` 覆盖 |
| AC-25 | F-12 | 读取页面但不在更新参数中给 `--revision`；执行只改标题的更新 | 退出 0；CLI 自动使用读取到的 revision；正文保留；revision 增加 1 |

### 11.6 评论

| 编号 | 对应功能 | 前置条件与操作 | 预期可观察结果 |
| --- | --- | --- | --- |
| AC-26 | F-13 | 对刚创建、尚无评论的页面执行 `kb comment list <pagePublicId> --json`；再加一条评论后重试 | 首次退出 0，`data.comments: []`；未登录时退出 2；无权限页面退出 3 |
| AC-27 | F-14、F-23 | 执行 `kb comment add <pagePublicId> --body "CLI root comment" --json`，取 `publicId`；再执行 comment list | 新增退出 0，`data.publicId` 非空；列表中根评论 `body` 精确为 `CLI root comment`，`author` 为当前用户的显示名（服务端返回），`parentId:null`；网页评论面板也能看到 |
| AC-28 | F-14 | 取 AC-27 的根评论公开键；执行 `kb comment add <pagePublicId> --body "CLI reply" --reply-to <rootCommentKey> --json`；再 comment list | 回复退出 0；根评论的 `replies` 数组包含正文 `CLI reply` 的评论；该回复 `parentId` 等于根评论数字 `id` |
| AC-29 | F-15、F-23 | 执行 `kb comment add ... --body "to-delete" --json` 取公开键；执行 `kb comment delete <commentKey> --json`；再 comment list | 删除退出 0，`data.ok:true`；list 中不再出现该 `publicId` 或正文；stdout/stderr 无 token |
| AC-30 | F-14、F-15、F-17 | 在网页个人中心创建 read scope token；执行 `kb comment add <pagePublicId> --body "read-token-write" --token <read-token> --json` 和 `kb comment delete <commentKey> --token <read-token> --json` | 两条均退出 3，`error.code:"FORBIDDEN"`；评论数量不变；提示只读令牌不能修改内容；不自动改用配置中的 write token |

### 11.7 统一 JSON、安全与交互

| 编号 | 对应功能 | 前置条件与操作 | 预期可观察结果 |
| --- | --- | --- | --- |
| AC-31 | F-16 | 对 search、page get、page list、page create、page update、comment list/add/delete 逐条加 `--json`，记录 stdout/stderr | 每个成功命令 stdout 恰好一个换行结尾的 JSON、`ok:true`、`data` 为对象/数组；stderr 为空；无彩色控制字符；`JSON.parse(stdout)` 全部成功 |
| AC-32 | F-03、F-17 | 用 `kb search x --token invalid --json`，以及 `KB_TOKEN=invalid kb page get <key> --json` | 均退出 2、`error.code:"AUTH"`、`status:401`；stdout 为空；错误对象不含输入 token |
| AC-33 | F-06、F-07、F-16 | 在一组命令中取配置 token T：成功 login、成功 whoami、成功 page get、故意 404、故意 409、故意断网；捕获所有输出，并运行一次 `grep -F "$T"` 扫描 | 任何 stdout/stderr/日志/临时文件都不命中 T；配置仍为 600；退出码分别符合 0/0/0/4/5/6 |
| AC-34 | F-22 | 用 `</dev/null` 运行 `page update` 和 `comment delete`（带完整参数），不提供任何额外确认输入 | 两条命令不等待 stdin、不出现交互确认提示；按正常结果退出 0 或按服务端错误退出对应码 |

## 12. 交付与验证边界

- 本 PRD 只定义产品规格；实现、测试与独立验证分别由研发和质量验证完成。
- 自动化验证至少覆盖 AC-01～AC-34；无法在本机复现的权限项（如 AC-30）需在结果中写明使用哪个账号、哪个空间和哪条证据。
- 交付说明必须列出 P1 项是否完成；未完成的 P1 不得静默跳过。
- 只有 `docs/PRD/kb-cli.md` 是本 PRD 任务的产出，不以此文件代表 CLI 已实现。
