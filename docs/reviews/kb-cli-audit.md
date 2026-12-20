# kb CLI 技术现状审查与实测（T1 事实底稿）

> 范围：`cli/`（`kb`）技术现状审查、PRD 覆盖核对、实测证据；附带 `sync/`（`zhixu-sync`）定位说明。
> 不做最终评级，不写对外结论摘要。
>
> 审查环境：
> - 工作目录：`/Users/zhangwenzheng/.janus/work/runs/rmxsdx1fa`（detached HEAD，`1f53f61`；本次审查期间未切分支、未提交）。
> - 运行时：Node `v24.22.0`，npm `11.19.1`，macOS（Darwin 27.2.0）。
> - 真实后端：`http://localhost:8765`（`GET /api/auth/me` 无凭据返回 200）；网页：`http://localhost:5173`（返回 200）。
> - 所有 CLI 实测均用 `node cli/bin/kb.js` 运行当前 worktree 代码；配置隔离使用 `HOME=$(mktemp -d)`；真实 `~/.kb/config.json` 仅被只读读取（未修改、未打印 token），写路径全部用本地临时 stub（`127.0.0.1:18765`）验证。
> - 实测时本机配置对应的真实用户是 `zhangwenzheng`（显示名「张文正」，系统管理员），不是 PRD A-02 的演示账号 `admin`。

---

## A. 现状盘点

### A.1 目录与代码结构

`cli/` 共 22 个受 Git 跟踪文件（提交 `1d54746` 一次性加入 `cli/` 与 `docs/PRD/kb-cli.md`，共 22 files / 2718 insertions；`git log --oneline -- cli` 只有 `1d54746` 一条）。

| 路径 | 行数 | 作用 |
| --- | ---: | --- |
| `cli/bin/kb.js` | 5 | 可执行入口：调用 `main(process.argv.slice(2))` 并写 `process.exitCode` |
| `cli/src/main.js` | 97 | 命令分发、帮助短路、错误兜底、退出码 |
| `cli/src/args.js` | 219 | 命令识别、全局/命令选项表、`--opt=value`、`--`、重复/未知/缺值校验 |
| `cli/src/config.js` | 135 | `~/.kb/config.json` 读写、0600/0700、权限收紧、原子写、logout 清 token |
| `cli/src/server.js` | 34 | 服务地址规范化（去尾部 `/`、去 `/api`、拒绝非 http(s)/凭据/query/hash） |
| `cli/src/runtime.js` | 76 | `--server`/`KB_SERVER`/配置/默认值解析、token 优先级与格式校验 |
| `cli/src/http.js` | 88 | 基于内置 `fetch` 的 `ApiClient`、30s 超时、非 JSON/HTTP 错误映射、Set-Cookie 解析 |
| `cli/src/errors.js` | 67 | 退出码/错误码表、`CliError`、`httpError`、错误信封 |
| `cli/src/output.js` | 28 | `emitSuccess`/`emitError`（JSON 信封与普通文本） |
| `cli/src/help.js` | 201 | 根帮助与全部子命令帮助文本 |
| `cli/src/commands/common.js` | 18 | `authenticated()` 组合 runtime + ApiClient |
| `cli/src/commands/auth.js` | 169 | `login`（含隐藏密码输入）、`whoami`、`logout` |
| `cli/src/commands/search.js` | 37 | `search` |
| `cli/src/commands/pages.js` | 156 | `page get/list/create/update` |
| `cli/src/commands/comments.js` | 70 | `comment list/add/delete` |
| `cli/test/args.test.js` | 76 | 参数解析 7 个测试 |
| `cli/test/cli.test.js` | 462 | 入口级流程（本地 HTTP stub）15 个测试 |
| `cli/test/config.test.js` | 78 | 配置权限/原子写/logout 4 个测试 |
| `cli/test/server.test.js` | 40 | 服务地址规范化 3 个测试 |
| `cli/README.md` | 157 | 使用说明、退出码、安全、限制、测试与 artifacts 声明 |
| `cli/package.json` | 16 | 包元数据、bin、test 脚本、engines |

行数统计（`wc -l`）：

- 源码 + 入口：`cli/src/*.js` + `cli/src/commands/*.js` = 1395 行，加 `cli/bin/kb.js` 5 行 = **1400 行**；
- 测试：`cli/test/*.test.js` = **656 行**；
- 文档：`cli/README.md` 157 行；`cli/package.json` 16 行。
- 合计（源码+入口+测试）= **2056 行**。

### A.2 命令清单

由 `cli/src/args.js:40-63`（命令定义）、`cli/src/main.js:12-24`（handler 表）与 `cli/src/help.js:3-37`：

| 命令 | 选项（除全局外） | Handler |
| --- | --- | --- |
| `login` | `--username`（必填）、`--password` | `commands/auth.js:71` |
| `whoami` | 无 | `commands/auth.js:138` |
| `logout` | 无 | `commands/auth.js:156` |
| `search <query>` | `--limit <1..50>`（默认 20） | `commands/search.js:16` |
| `page get <pageKey>` | 无 | `commands/pages.js:32` |
| `page list` | `--space <spaceKey>`（必填） | `commands/pages.js:53` |
| `page create` | `--space`、`--title`（必填）、`--parent`、`--content` / `--content-file`（互斥） | `commands/pages.js:76` |
| `page update <pageKey>` | `--title` / `--content` / `--content-file`（至少一个）、`--revision` | `commands/pages.js:111` |
| `comment list <pageKey>` | 无 | `commands/comments.js:6` |
| `comment add <pageKey>` | `--body`（必填）、`--reply-to` | `commands/comments.js:35` |
| `comment delete <commentKey>` | 无 | `commands/comments.js:60` |
| `help [command] [subcommand]` | 无 | `main.js:67-75` |
| 全局选项 | `--server <url>`、`--token <token>`、`--json`、`--help`/`-h` | `args.js:3-8` |

### A.3 依赖情况

- `cli/package.json` 没有 `dependencies` / `devDependencies`（16 行全文见文件）；`"type": "module"`、`"private": true`、`"bin": {"kb": "./bin/kb.js"}`（`:7-9`）、`"engines": {"node": ">=18"}`（`:13-15`）、`"scripts": {"test": "node --test test/*.test.js"}`（`:10-12`）。
- 运行时只用 Node 内置模块：`node:crypto`、`node:fs/promises`、`node:os`、`node:path`、`node:readline` 与全局 `fetch`（源码 import 可见）。
- worktree 内没有 `cli/node_modules`（`ls cli/node_modules` → No such file or directory）；测试无需安装依赖即可运行。

### A.4 安装与 PATH 现状

- `cli/package.json:7-9` 声明了可执行名 `kb`，符合 F-01/C-02。
- 本机 PATH 上的 `kb` 已存在，但链接到**主仓库**，不是本 worktree：

  ```text
  $ which kb
  /Users/zhangwenzheng/github/Janus/dist/Janus.app/Contents/Resources/node/bin/kb
  $ ls -l $(which kb)
  .../bin/kb -> ../lib/node_modules/zhixu-kb-cli/bin/kb.js
  $ npm ls -g --depth=0 | grep zhixu-kb-cli
  └── zhixu-kb-cli@1.0.0 -> ./../../../../../../../intelligencehub/cli
  ```

  结论：`npm link` 已做过一次（Dec 14 17:32），全局链接指向 `/Users/zhangwenzheng/github/intelligencehub/cli`（主仓库），不是当前 worktree。因此直接用 `kb` 命令跑到的不是本 worktree 版本（本次所有实测改用 `node cli/bin/kb.js`）。
- 代码一致性：`diff -rq cli /Users/zhangwenzheng/github/intelligencehub/cli` 只报告 `Only in .../intelligencehub/cli: artifacts`，其余源码/测试/文档无差异。也就是说主仓库与 worktree 的 CLI 代码当前一致，但主仓库多出一个未跟踪且被忽略的 `artifacts/` 目录（见 B.6）。

### A.5 第二个 CLI：`zhixu-sync` 的现状定位（仅定位）

- 位置：`sync/`，`package.json` 名称 `zhixu-sync@0.1.0`，没有 `bin` 字段，只能通过 npm scripts（`"dev"/"start"/"login"/"sync"` → `tsx src/cli.ts`）或 `npx tsx src/cli.ts` 运行；`sync/package.json` 有运行时依赖 `chokidar`、`jsdom`、`tsx`，devDependencies 有 TypeScript 类型包；`sync/README.md:17-19` 声明需要 Node.js 20+，需 `cd sync && npm install`。worktree 中同样没有 `sync/node_modules`。
- 源码规模：`sync/src/*.ts` 1170 行（`sync.ts` 510、`login.ts` 159、`vault.ts` 114、`cli.ts` 105、`api.ts` 81、`util.ts` 70、`config.ts` 55、`types.ts` 50、`markdown.ts` 26），另有 `scripts/markdown-smoke.ts` 24 行、`sync/README.md` 102 行；无 `*.test.*` 自动化测试。
- 定位：面向开发者的本地 Markdown 双向同步工具（`sync/README.md:1-15`），把知识空间同步为本地文件夹，维护 `.zhixu/manifest.json` 与冲突副本，`sync --watch` 常驻，另有 `status`、`resolve`；与 `kb`（终端读+写核心 CLI）是两套独立工具，不共享代码，未进入 `cli/` 的 PRD 范围。
- 命令面（`sync/src/cli.ts:8-27`）：`login --vault --server --space [--username]`、`sync [--watch] [--full]`、`status`、`resolve --page <id> --keep local|server`；支持 `KB_VAULT/KB_SERVER/KB_SPACE/KB_TOKEN/KB_USERNAME/KB_PASSWORD` 环境变量。
- 凭据：登录创建**一年期**（`expiresInDays: 365`，`sync/src/login.ts:106`）PAT，保存在 `<vault>/.zhixu/config.json`（`sync/README.md:98` 称 0600）；不同于 `kb` 存放在 `~/.kb/config.json`。同步工具创建的是长效令牌，且未提供撤销流程（README 提示到网页端撤销）。
- 与 `kb` 的边界：`sync/README.md:88-94` 声明当前是 `tsx` 开发模式、本地新建页面/本地删除同步未完成（M5）、只支持有限 Markdown schema；其业务实现本次不做深入审查。

---

## B. PRD 对照

### B.1 `npm test` 真实结果

命令：`cd cli && npm test`（Node v24.22.0）：

```text
> zhixu-kb-cli@1.0.0 test
> node --test test/*.test.js

ℹ tests 29
ℹ suites 0
ℹ pass 29
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 223.615667
```

**通过 29 / 失败 0 / 总数 29**。按文件拆分（`grep -c '^test('`）：`args.test.js` 7、`cli.test.js` 15、`config.test.js` 4、`server.test.js` 3。全部测试使用本地 stub 或直接单元调用，没有真实后端集成测试。

### B.2 覆盖分类图例

- **✅ 自动化直接覆盖**：仓库测试直接断言该 AC 的主要可观察结果（多为本地 HTTP stub，并非真实后端）。
- **⚠️ 部分自动化 / 仅相邻测试**：有测试涉及其中一部分，但没有完整断言该 AC 的全部操作或结果。
- **🧪 无自动化、本次人工实测通过**：本次用真实后端只读探测或临时 stub 手工验证通过，仓库测试未覆盖。
- **❌ 无证据 / 无法确认**：本次未能复现或缺乏可核对证据。

### B.3 PRD 功能 F-01～F-23 逐条覆盖表

| 编号 | 优先级 | 状态 | 证据 / 说明 |
| --- | --- | --- | --- |
| F-01 | P0 | ⚠️ 已实现；无自动化验证 `npm link` | `cli/package.json:7-9` 声明 bin `kb`；本机全局已 link 到主仓库（见 A.4），不是 worktree。无测试执行 `npm link`。 |
| F-02 | P0 | ✅ 已实现且有自动化 | `cli/src/server.js:5-34`；`cli/test/server.test.js` 3 项覆盖规范化/部署前缀/拒绝；`cli/src/runtime.js:10-36,48-49` 优先级；`cli/test/cli.test.js` whoami 用 `--server` 覆盖配置（`:158-171`）。`KB_SERVER` 优先级无自动化（本次人工实测见 AC-08）。 |
| F-03 | P0 | ✅ 已实现且有自动化 | `cli/src/runtime.js:41-51`；`cli/test/cli.test.js:173-195` 断言 `--token > KB_TOKEN > 配置` 且配置 token 未被改写。 |
| F-04 | P0 | ⚠️ 已实现，仅 stub 自动化 | `cli/src/commands/auth.js:71-136`；`cli/test/cli.test.js:94-156`（成功创建 write PAT、注销会话、失败不落盘、不输出 token）。未对真实后端成功登录（见 E）。 |
| F-05 | P0 | ✅ 已实现；stub 自动化 + 真实只读实测 | `auth.js:138-154`；`cli.test.js:158-171`；真实后端 `whoami --json` 返回 `{"ok":true,"data":{"user":{"id":6,"username":"zhangwenzheng",...,"role":"admin",...},"server":"http://localhost:8765"}}`，exit 0；无凭据 exit 2 `AUTH`。 |
| F-06 | P1 | ✅ 已实现且有自动化 | `auth.js:156-169`；`cli.test.js:403-414`、`config.test.js:69-78` 断言清 token、保留 server、0600、`revokedOnServer:false`。真实后端临时 HOME 实测 `logout` 后旧 token 仍可 `whoami`（见 AC-10）。 |
| F-07 | P0 | ✅ 已实现且有自动化 | `config.js:32-114,116-131`；`config.test.js:21-53` 覆盖 0700/0600、原子替换、644→600；真实后端临时 HOME 实测 644→600 且 exit 0（AC-11）。“无法收紧则拒绝”分支只有代码（`config.js:43-50`），无自动化。 |
| F-08 | P0 | ✅ 已实现且有自动化 | `search.js:6-37`；`cli.test.js:197-232` 覆盖 JSON 信封、limit 截断、空白查询本地拒绝、limit 0/51/abc/-1；真实后端 `search '画板' --limit 1 --json` 返回 1 条命中。 |
| F-09 | P0 | ⚠️ 已实现，无页面 get 成功路径自动化 | `pages.js:32-51`（URL 带 `?sync=true`）；`cli.test.js:238-282` 只在 page update 的 GET 中断言过 URL；真实后端 `page get iIyADTwqS4WN5Tc6wpMm2x --json` exit 0，返回 24 个字段（含 `publicId,title,content,revision,spaceName,...`）；`page get no-such-page-key` exit 4 `NOT_FOUND`。 |
| F-10 | P0 | ⚠️ 已实现，无自动化 | `pages.js:53-74`；真实后端 `page list --space 4 --json` exit 0，29 项，字段为 `id,publicId,parentId,title,icon,position`；`--space no-such-space` exit 4 `NOT_FOUND`。测试中无 `page.list` 成功用例。 |
| F-11 | P0 | ⚠️ 已实现，无自动化 | `pages.js:76-109`；本次临时 stub 实测 basic / 空正文 / `--parent` 解析为数字 id 均成功，请求前本地校验空标题。无真实后端写操作（见 E）。 |
| F-12 | P0 | ✅ 部分自动化（stub） | `pages.js:111-156`；`cli.test.js:234-282` 断言只改标题合并正文、自动 revision、不发 `icon`、payload 精确；本次 stub 补测只改正文、显式 `--revision 0`、空标题、409 冲突、404。真实后端写未做。 |
| F-13 | P0 | ⚠️ 已实现，无自动化 | `comments.js:6-33`；真实后端对页面 `iIyADTwqS4WN5Tc6wpMm2x` 调 `comment list` exit 0，返回 `{"comments":[],"engagementVersion":21,"likers":[...],"likeCount":1,"likedByMe":true}`；有嵌套回复的非空场景未在真实后端复现。 |
| F-14 | P0 | ⚠️ 已实现，仅 payload 自动化 | `comments.js:35-58`；`cli.test.js:284-326` 断言 trim、`parentPublicId`、空正文本地拒绝且零请求；无真实后端新增评论。 |
| F-15 | P0 | ⚠️ 已实现，无成功路径自动化 | `comments.js:60-70`；`cli.test.js:376-401` 仅测只读 token 403；本次 stub 实测 `comment delete c1 </dev/null --json` exit 0 `{"ok":true,"data":{"ok":true}}`。 |
| F-16 | P0 | ✅ 已实现，部分自动化 | `output.js:5-28`、`main.js:47-55`；`cli.test.js` 多个用例断言单行 JSON、stdout/stderr 分离、空 stdout；未覆盖所有命令的 `--json`（AC-31）。 |
| F-17 | P0 | ✅ 已实现且有自动化 | `errors.js:1-67`；`cli.test.js:328-354` 覆盖 400→7、401→2、403→3、404→4、409→5、500→6，`status` 保留、message 取服务端 `error`；`cli.test.js:430-434` 覆盖 418→NETWORK 且 status 保留；真实后端 401/404 实测一致。 |
| F-18 | P0 | ✅ 部分自动化 + 人工实测 | `help.js:3-201`、`main.js:57-80`；`cli.test.js:436-462` 验证 `--help` 不读坏配置、不联网、含 login 与 page 子命令；人工实测 `--help`、`help page`、`page --help`、`comment add --help` 均 exit 0，`help unknown` exit 1 `USAGE`。 |
| F-19 | P1 | 🧪 已实现，无自动化 | `pages.js:7-19,81-82,119`；本次 stub 实测 `--content-file` 成功、文件不存在 exit 1 `USAGE`、同时给 `--content`/`--content-file` exit 1；均未发后续写请求（源码在认证/请求前校验，`pages.js:81-84,119-124`）。 |
| F-20 | P1 | ✅ 已实现且有自动化 | `search.js:6-14`；`cli.test.js:197-232` 覆盖 `--limit 1` 与 0/51/abc/-1 本地拒绝；帮助与 README 均写 1..50 默认 20。 |
| F-21 | P1 | ⚠️ 已实现，部分自动化 | `http.js:29` 30s AbortController；`http.js:41-56` 断网/超时/非 JSON；`cli.test.js:416-428` 断网 exit 6 无堆栈；本次 stub 非 JSON 200 → `{"ok":false,"error":{"code":"NETWORK","message":"服务返回了无法解析的响应","status":200}}` exit 6。30s 超时路径未实际等待验证，仅源码。 |
| F-22 | P0 | 🧪 已实现，人工实测；无自动化 | `auth.js:8-61` 仅 login 需要密码；`pages.js:111-156`、`comments.js:60-70` 无确认；本次 `page update ... </dev/null` 与 `comment delete ... </dev/null` stub 均 exit 0；`login --username admin` 且 `</dev/null` 无密码 → exit 1 `USAGE: 缺少密码...`。 |
| F-23 | P0 | ⚠️ 已实现，架构无缓存；真实写入未验证 | 所有命令直接发起 HTTP 请求，无本地缓存（`commands/*.js`）；stub 验证通过；真实后端写入后的“再 get/list 可见”本次未做（E）。 |

**P1 项状态（PRD 要求交付说明列明）**：

| P1 功能 | 实现 | 自动化测试 | 备注 |
| --- | --- | --- | --- |
| F-06 `logout` 明确 `revokedOnServer:false` | 已实现 | 有（`cli.test.js:403`、`config.test.js:69`） | 真实后端只读实测一致 |
| F-19 `--content-file` | 已实现 | 无 | 本次 stub 实测通过；仓库测试无覆盖 |
| F-20 `search --limit` 1..50 默认 20 | 已实现 | 有（`cli.test.js:197`） | — |
| F-21 30s 超时与网络/5xx/非 JSON | 已实现 | 部分（断网、httpError 418；超时未测、非 JSON 未测） | 本次 stub 验证非 JSON 200 |

### B.4 PRD 验收标准 AC-01～AC-34 逐条覆盖表

| 编号 | 覆盖状态 | 证据 / 说明 |
| --- | --- | --- |
| AC-01 | ⚠️ 部分自动化 + 人工实测；`npm link` 未在 worktree 复跑 | `cli.test.js:436-462` 只测 `--help` 内容片段与不读配置/不联网，未测退出码/全命令清单/`help page`；本次实测 `node cli/bin/kb.js --help` 与 `help page` 均 exit 0 且含全部命令与全局选项。`which kb` 指向主仓库（A.4）。 |
| AC-02 | ⚠️ 部分自动化 + 人工实测 | `args.test.js:45-56` 覆盖缺子命令/未知命令；本次实测 `page --help`、`comment add --help` exit 0，`help unknown` exit 1 stderr `USAGE: 未知帮助主题 unknown...`、stdout 空；`unknown --json` 输出 USAGE JSON exit 1。仓库无 `main()` 级别该三条命令测试。 |
| AC-03 | ✅ 自动化直接覆盖 | `cli.test.js:416-428` 用 `--server http://127.0.0.1:9 whoami --json` 断言 exit 6、stdout 空、`NETWORK`、`status:0`、无堆栈。 |
| AC-04 | ⚠️ 部分自动化 + 人工实测 | AC-04 中 `search "   "` 由 `cli.test.js:217-221` 覆盖（exit 1 USAGE、无请求）；`page update` 缺标题/正文无自动化，本次实测 `page update abc --json` → `{"ok":false,"error":{"code":"USAGE","message":"至少提供 --title、--content 或 --content-file 之一","status":0}}` exit 1（本地检查在认证/请求前，`pages.js:113-124`）。 |
| AC-05 | ⚠️ 仅 stub 自动化；真实登录未做 | `cli.test.js:94-137` 断言 stdout JSON、`user.username`、`stored:true`、配置文件 600/目录 700、输出不含 token；stub 返回 64 位 token。未对真实后端成功 login（E）。 |
| AC-06 | ⚠️ stub 自动化 + 真实 401 人工实测 | `cli.test.js:139-156` 用 stub 401 断言 exit 2 AUTH、不落盘、不泄露密码；本次对真实后端 `KB_PASSWORD=wrong kb login --username admin --server http://localhost:8765 --json` → `{"ok":false,"error":{"code":"AUTH","message":"账号或密码不正确","status":401}}` exit 2，临时 HOME 无 `.kb` 生成。 |
| AC-07 | ⚠️ stub 自动化 + 人工实测（复用现有 token，未新建 T2） | `cli.test.js:173-195` 覆盖优先级；本次临时 HOME 配置写无效 token，`KB_TOKEN=<有效 token> whoami` exit 0；`KB_TOKEN=invalid whoami --token <有效 token>` exit 0；配置文件 token 仍为原无效值（未改写）。未按 AC 在网页新建 T2。 |
| AC-08 | ⚠️ 无自动化；人工实测通过 | 临时 HOME 配置 server 设为 `http://127.0.0.1:9`：`KB_SERVER=http://localhost:8765 whoami --json` exit 0；`KB_SERVER=http://127.0.0.1:9 whoami --server http://localhost:8765 --json` exit 0；配置中 server 仍为 `http://127.0.0.1:9`。仓库无 `KB_SERVER` 测试。 |
| AC-09 | ✅ 部分自动化 + 真实只读实测 | `cli.test.js:158-171` 覆盖有凭据成功；本次真实后端 `whoami --json` exit 0 `username:"zhangwenzheng"`；空 HOME `whoami --json` exit 2 `{"ok":false,"error":{"code":"AUTH","message":"未找到访问令牌，请先运行 kb login，或设置 KB_TOKEN","status":401}}`。 |
| AC-10 | ✅ 自动化 + 真实只读实测 | 自动化 `cli.test.js:403-414` 断言 `revokedOnServer:false`、配置无 token、0600；`config.test.js:69-78`。本次临时 HOME（真实 server + token）真实后端实测：`logout --json` exit 0 `{"ok":true,"data":{"server":"http://localhost:8765","stored":false,"revokedOnServer":false}}`；随后 `whoami` exit 2 AUTH；`KB_TOKEN=<旧 token> whoami` exit 0（旧 token 仍有效，符合 Q1-A）；输出无 token。 |
| AC-11 | ✅ 单元自动化 + 真实只读实测 | `config.test.js:40-53` 覆盖 644→600；本次临时 HOME 真实后端实测：644 → `whoami --json` exit 0，随后 `stat -f '%Lp'` 为 `600`。“无法 chmod”分支无测试（E）。 |
| AC-12 | ⚠️ 部分自动化（stub）；真实创建搜索未做 | `cli.test.js:197-215` 覆盖搜索信封、limit、字段透传；stub 返回含 `publicId/title/spaceName/excerpt`。本次真实后端 `search '画板' --limit 1 --json` 返回 `{"ok":true,"data":{"results":[{...,"publicId":"jjqhgJZe7VllIWKwYr03hq","title":"画板 · 产品方案与排期",...,"spaceName":"知序迭代",...,"excerpt":"..."}]}}`，stderr 空；未在真实后端创建新页面后搜索。 |
| AC-13 | ✅ 自动化直接覆盖 | `cli.test.js:217-221` 断言 exit 1、stdout 空、`USAGE`、stub 请求数不变（1）。 |
| AC-14 | ✅ 部分自动化（stub 数据） | `cli.test.js:197-232` 覆盖 `--limit 1` 结果长度与 0/51/abc/-1 拒绝且不发请求；未用真实后端多命中数据。 |
| AC-15 | ⚠️ 无页面 get 自动化；真实只读实测通过 | 真实后端 `page get iIyADTwqS4WN5Tc6wpMm2x --json` exit 0，`data.page` 含 `publicId,title,content,revision,spaceName` 等 24 字段；`page get no-such-page-key --json` exit 4 `{"ok":false,"error":{"code":"NOT_FOUND","message":"页面不存在","status":404}}`；stub 404 映射测试 `cli.test.js:328-354` 间接覆盖。 |
| AC-16 | ❌ 未验证 UI 最近访问；仅有源码/请求 URL 证据 | `pages.js:39` 固定 `?sync=true`；`cli.test.js:240` 断言 page update 的 GET URL 为 `/api/pages/by-key/pub?sync=true`；本次未在网页核对“最近访问”时间是否变化。 |
| AC-17 | ⚠️ 无自动化；真实只读实测通过 | 真实后端 `page list --space 4 --json` exit 0，29 项，每项 keys 为 `id,publicId,parentId,title,icon,position`（无正文）；真实后端控制器按 `ORDER BY position,id` 返回（`src/main/java/com/zhixu/kb/page/PageController.java` pageList 查询，输出实测顺序 position 0,1,2...）。 |
| AC-18 | ⚠️ 无专项自动化；真实只读实测通过 | 真实后端 `page list --space no-such-space --json` → `{"ok":false,"error":{"code":"NOT_FOUND","message":"知识空间不存在","status":404}}` exit 4，stdout 空。 |
| AC-19 | ❌ 真实后端写入未做；stub 通过 | 本次 stub `page create --space 4 --title New --content '<p>a</p>' --json` → `{"ok":true,"data":{"id":99,"publicId":"newpub","parentId":null}}` exit 0（stub 返回的附加 `parentId` 被原样透传）；真实后端未创建页面。 |
| AC-20 | ❌ 真实后端写入未做；stub 通过 | stub：`--parent noparent` 先 GET 父页再 POST，返回 `parentId:5`；父页 404 → exit 4 `NOT_FOUND`；父页不在空间的 400 由 stub 返回 → exit 7 `BAD_REQUEST`。无自动化。 |
| AC-21 | ❌ 真实后端写入未做；stub 通过 | stub：`--content-file` exit 0；不存在文件 exit 1 `USAGE: 无法读取 --content-file 文件：...`；`--content` + `--content-file` exit 1 `USAGE: --content 与 --content-file 不能同时使用`。无自动化。 |
| AC-22 | ⚠️ stub 自动化直接覆盖；真实写入未做 | `cli.test.js:234-282` 断言只改标题后 PUT payload `{title:"新标题",content:"<p>keep-body</p>",revision:3,echoContent:true}`、无 `icon`、响应 revision 递增；本次 stub 只改正文同样保留标题。真实后端写未做。 |
| AC-23 | ⚠️ 无专项自动化；stub 通过 | 本次 stub `page update pub --content '<p>new-body</p>' --json` → `{"ok":true,"data":{"revision":4,...,"title":"旧标题",...,"content":"<p>new-body</p>"}}` exit 0（标题保留）。 |
| AC-24 | ⚠️ 错误映射有自动化；冲突更新流程仅 stub 实测 | `cli.test.js:328-354` 覆盖 409→exit 5 `CONFLICT`；本次 stub `page update pub --title x --revision 2 --json`（stub 对 revision 2 返回 409）→ `{"ok":false,"error":{"code":"CONFLICT","message":"页面已被其他人修改","status":409}}` exit 5。真实后端写未做。 |
| AC-25 | ✅ stub 自动化直接覆盖 | `cli.test.js:234-282` 未给 `--revision` 时 GET 当前 revision 3 并用于 PUT。真实写入未做。 |
| AC-26 | ⚠️ 无自动化；真实只读实测部分通过 | 真实后端空评论列表 exit 0 `{"comments":[],...}`；未登录 exit 2（AC-09 同类）；无权限 403 由错误映射测试间接覆盖，未在真实无权限页面复现。 |
| AC-27 | ❌ 真实后端写入未做；仅 payload stub | `cli.test.js:284-310` 断言 `comment add` 发送 `{body:"CLI reply",parentPublicId:"root1"}` 并透传 `publicId`；本次未在真实后端新增评论。 |
| AC-28 | ❌ 真实后端写入未做；仅 payload stub | 同 AC-27：`--reply-to` 转为 `parentPublicId`（`comments.js:49-50`、`cli.test.js:284-310`）；真实回复与 `parentId` 核对未做。 |
| AC-29 | ❌ 真实后端写入未做；stub 通过 | 本次 stub `comment delete c1 --json` + `</dev/null` → `{"ok":true,"data":{"ok":true}}` exit 0；未对真实评论删除。 |
| AC-30 | ❌ 真实只读 token 未复现；stub 403 自动化 | `cli.test.js:376-401` 用 stub 断言只读 token 的 403 原样映射 `FORBIDDEN`、message 透传、不切换配置 token、只发 1 次请求；本次未创建/使用真实只读 token。 |
| AC-31 | ⚠️ 部分自动化 + 人工抽样 | 自动化覆盖 search、page update、comment add、logout、whoami 等 `--json`；另有 stub 覆盖 page get/create/update/comment delete。未对全部 8 类成功命令做一次系统记录；本次人工抽样输出均为单行 JSON、stderr 空（错误路径 stdout 空）。 |
| AC-32 | ✅ 部分自动化 + 真实实测 | `cli.test.js:356-374`：`search x --token invalid --json` → exit 2 `AUTH/401`，无请求、不含输入 token。本次真实后端 `KB_TOKEN=invalid page get 12 --json` → `{"ok":false,"error":{"code":"AUTH","message":"访问令牌格式无效","status":401}}` exit 2；`KB_TOKEN=<64 位全 a> whoami --json` → `{"ok":false,"error":{"code":"AUTH","message":"访问令牌无效、已过期或已撤销","status":401}}` exit 2。 |
| AC-33 | ❌ 未按原矩阵完整执行；局部证据 | 本次检查过自己运行的真实只读与 stub 输出未出现真实 token；`cli.test.js:129-130,155,372,427` 对个别路径断言不含 token/堆栈。未复用同一 token T 跑完 login/whoami/get/404/409/断网并 `grep -F`，真实写入也未做。 |
| AC-34 | ❌ 真实 update/delete 未做；stub 通过 | 本次 stub `page update ... </dev/null` 与 `comment delete ... </dev/null` 均 exit 0、无提示、无挂起；无自动化测试（`cli.test.js` 的 invoke 用非 TTY 空异步迭代 stdin，但未覆盖该两命令）。 |

统计（按上表覆盖状态列计）：

- 标为 ✅ 的共 8 条：AC-03、AC-09、AC-10、AC-11、AC-13、AC-14、AC-25、AC-32。其中 AC-03、AC-13、AC-25 为自动化直接完整断言；AC-09、AC-10、AC-11、AC-14、AC-32 以自动化或单元测试 + 本次真实只读实测为主（AC-32 的 `KB_TOKEN` 路径未自动化）。
- 标为 ⚠️ 的共 16 条：AC-01、AC-02、AC-04、AC-05、AC-06、AC-07、AC-08、AC-12、AC-15、AC-17、AC-18、AC-22、AC-23、AC-24、AC-26、AC-31（多为 stub 局部自动化，真实后端部分缺失或未做）。
- 标为 ❌ 的共 10 条：AC-16、AC-19、AC-20、AC-21、AC-27、AC-28、AC-29、AC-30、AC-33（真实后端部分/网页核对缺失），以及 AC-34（仅 stub 验证、无自动化；表内归入❌保守计数）。
- 更准确的总体事实：**34 条 AC 中，仓库自动化测试真正覆盖到的多为 stub 级局部行为；没有一条 AC 有“真实后端端到端”自动化测试**。`cli/test/cli.test.js` 15 项测试集中在 login/whoami/token 优先级/search/update 合并/comment add/错误映射/logout/断网/帮助；**`page get` 成功路径、`page list`、`page create`、`page update` 的正文分支/冲突分支、`comment list`、`comment delete` 成功路径、`--content-file`、超时、非 JSON 均无仓库自动化测试**。

### B.5 README / PRD / 实际实现不一致清单

1. **README 声称的 artifacts 不在仓库中（重要）**
   - `cli/README.md:157`：

     ```text
     真实后端验证脚本与脱敏日志见 `artifacts/e2e-real.sh`、`artifacts/e2e-real.log`，结论和接口差异见 `artifacts/e2e-report.md`。
     ```

   - 在 worktree 中检查：`ls -la cli/artifacts` → `No such file or directory`；`find . -name 'e2e-real*' -o -name 'e2e-report*'`（排除 node_modules）无结果；`git show --stat 1d54746` 的 22 个文件不含 artifacts；`git ls-files cli` 共 20 个文件，无 artifacts。
   - `git check-ignore -v cli/artifacts/e2e-report.md` → `.gitignore:3:artifacts/ cli/artifacts/e2e-report.md`（`.gitignore` 第 3 行的 `artifacts/` 忽略任意目录下的 `artifacts/`）。
   - 主仓库工作区（`/Users/zhangwenzheng/github/intelligencehub`）的 `cli/artifacts/` 下确实存在 `e2e-real.sh`（12368 bytes）、`e2e-real.log`（11390 bytes）、`e2e-report.md`（3212 bytes），时间 Dec 14 20:01，但它们是**未跟踪且被 `.gitignore` 忽略的本地文件**，克隆仓库或本 worktree 拿不到，无法作为可复现的仓库交付物。
   - 另：`e2e-report.md` 内文引用的路径是 `artifacts/e2e-real.log` / `artifacts/e2e-real.sh`，而主仓库实际位于 `cli/artifacts/...`（相对 README 所在 `cli/` 目录可对上；相对仓库根则不存在）。
2. **e2e-report 与 PRD 的 revision 初值表述不一致（文档过期）**
   - 主仓库 `cli/artifacts/e2e-report.md` 的「实际接口与 PRD 差异」写：“AC-19：新建页面初始 revision — PRD 预期：`revision:0`；实际后端：新建后 `page get` 返回 `revision:1`…E2E 改为记录初始 revision”。
   - 但当前 `docs/PRD/kb-cli.md:457` 已写“`revision` 为服务端新建初始值（当前实测为 1）”，即 PRD 已按实测更新，报告仍声称 PRD 预期 0。
3. **`login` 普通文本输出顺序与 PRD 示例相反**
   - PRD `docs/PRD/kb-cli.md:260` 建议格式：`已登录 admin（张小龙），配置已保存到 ~/.kb/config.json`（用户名在前、显示名在后；whoami 示例 `admin\t张小龙\tadmin\t...` 也是用户名在前）。
   - 实现 `cli/src/commands/auth.js:134`：`已登录 ${displayNameOf(user)}（${usernameOf(user)}），配置已保存到 ...`，实际为显示名在前、用户名在后（如真实实测 whoami 输出 `zhangwenzheng\t张文正\t...`，login 文本会是 `已登录 张文正（zhangwenzheng）...`）。属文案不一致（PRD 6.3 注明普通文本不承诺稳定）。
4. **PRD 头部状态与已实现选择不一致**
   - `docs/PRD/kb-cli.md:4` 写“状态：首版范围为「读 + 写核心」，待确认第 10 节的三项产品选择”；但 §3 A-03/A-04/A-06/A-07/A-08、§6/§8 的 AC 以及实现均已按第 10 节“建议 A”落地（HTML、自动读取 revision、仅清本地 token 等），状态行未更新。
5. **根 README 未提及 `kb` CLI**
   - `grep -n -i -E 'kb-cli|\bkb\b|cli/' README.md docs/ROADMAP.md`：根 `README.md` 仅命中第 52 行（`VITE_API_BASE` 部署说明与 `KB_CORS_ORIGINS`，大小写不敏感匹配到 `kb`），与该 CLI 无关；`docs/ROADMAP.md` 仅命中第 72 行（画板渲染引擎说明中的 `gzip 56 KB`）。根 `README.md` 的标题（功能/开发/构建与部署/演示账号/API 概览/安全）没有 CLI 安装或入口说明。CLI 唯一入口文档是 `cli/README.md`。
6. **README 未列出的实现行为差异（信息缺口，非错误）**
   - `cli/README.md` 的“开发与测试”没有说明 `--server`/`--token` 传空字符串会被当作未提供（见 C-02）；没有说明多余位置参数会被静默忽略（见 C-01）；没有说明以 `-` 开头的选项值需用 `--opt=value`（见 C-07）；也没有给出无 `--log`/调试开关的说明。
   - PRD §5.2 写 `page create` 成功输出 `data` 关键字段 `{id,publicId}`；实现直接透传服务端 `result.data`（`pages.js:107-108`）。真实后端 `PageController.create` 恰好只返回 `Map.of("id", id, "publicId", ...)`，所以在真实后端下一致；但在 stub/未来服务端多返回字段时会原样透传（本次 stub 出现 `parentId:null`），不是严格字段白名单。
   - PRD §6.2/§6.4 写本地参数/网络错误 `status:0`、缺凭据/无效 token 属 AUTH；实现本地“未找到访问令牌/令牌格式无效”使用 `status:401`（`runtime.js:54,57`、`errors.js:34`），`status` 并非 HTTP 响应（没有发请求）。AC 未对此断言，但严格对照“status 是 HTTP 状态码”存在口径模糊。
7. **README 中 `npm unlink` 与 help 细节**：`cli/README.md:17` 写 `npm unlink -g zhixu-kb-cli`；本机实际全局包名匹配，未发现错误。`cli/README.md:41` 的 logout 描述与实现一致。

---

## C. 缺陷与风险清单

> 严重度仅为技术风险分级（高/中/低），不是最终质量评级。每条给出类别、位置、证据、影响。

### C-01【中｜正确性/参数解析】多余位置参数被静默忽略

- 位置：`cli/src/commands/search.js:17`（只取 `positionals[0]`）、`cli/src/commands/pages.js:33,112`、`cli/src/commands/comments.js:7,36,61`、`cli/src/commands/auth.js`（whoami/logout 不检查 positionals）；解析器 `cli/src/args.js:193-213` 不拒绝多余位置参数。
- 证据（真实后端只读实测）：

  ```text
  $ node cli/bin/kb.js whoami extra --json --server http://localhost:8765
  {"ok":true,"data":{"user":{"id":6,"username":"zhangwenzheng",...},"server":"http://localhost:8765"}}
  exit=0

  $ node cli/bin/kb.js search '画板' zzzzz-no-such --limit 1 --json --server http://localhost:8765
  {"ok":true,"data":{"results":[{"id":131,"publicId":"jjqhgJZe7VllIWKwYr03hq","title":"画板 · 产品方案与排期",...

  $ node cli/bin/kb.js page get 12 ignored-second-key --json --server http://localhost:8765
  {"ok":true,"data":{"page":{"id":12,"publicId":"iIyADTwqS4WN5Tc6wpMm2x",...}}   （忽略第二个位置参数）
  ```

- 影响：AI/脚本未给多词查询加引号（`kb search 发布 流程`）时只会搜索第一个词且成功退出，静默错答；`page get old new` 这类重命名/粘贴错误不会报错；与 PRD 5.3“参数错误退出 1”的精神不一致。建议（仅记录，不在本任务改代码）拒绝 `positionals` 多余项或明确报错。

### C-02【中｜配置/凭据覆盖】空字符串 `--server ''` / `--token ''` 被当作“未提供”，静默回退到环境变量/配置/默认值

- 位置：`cli/src/runtime.js:6-8`（`nonEmpty`）、`:11-12,41-42`（flag 经 `nonEmpty`）、`:48-51`（`??` 链）。
- 证据：
  - 本次临时 HOME 配置 `server=http://127.0.0.1:18765`、有效 token，对 stub 执行 `whoami --token '' --json` 与 `whoami --server '' --json`，stub 收到 `GET /api/auth/me auth=present`（说明用了配置的 server 与 token），而非报参数错误。
  - 早先无配置临时 HOME + `KB_TOKEN=<全 a 64 位>` 执行 `whoami --server '' --json`，实际请求打到默认 `http://localhost:8765`，返回真实后端 401。
- 影响：调用方显式传入空值（常见于未设置的 shell 变量 `--server "$KB_URL"`）不会报错，而会静默使用环境变量/配置文件中的另一个地址与 token；存在“以为覆盖了却没有覆盖”、甚至把配置 token 发往 `KB_SERVER` 指向的地址的风险。PRD 未规定空值语义；行为至少应显式报 `USAGE`。

### C-03【中｜正确性/数据安全】`page update` 未提供正文时，若 GET 响应缺少 `page.content` 会静默写入空串

- 位置：`cli/src/commands/pages.js:136-146`：`content = ... : page.content;` 随后 `content: content ?? ''`（`:145`）。
- 证据（源码）：`page.content` 未做“必须为 string”校验，只有 `id`/`revision` 被校验为整数（`:133-134`）；若服务端/代理/将来版本返回的页面对象缺少 `content` 字段，请求体仍会发送 `"content": ""`。PRD §5.4 明确警告 `PUT /api/pages/{id}` 缺少 `content` 会清空正文，CLI 现有设计依赖“读取补齐”；补齐字段缺失时没有保护。
- 影响：只改标题的更新可能把正文清空（数据丢失），且服务端不会报错。正常真实后端 `page get` 含 `content`（本次实测 24 字段、正文 44761 字符），因此属于边界防御缺口，而非现有正常路径必现 bug。建议：GET 结果 `content` 非 string 时报 NETWORK/校验错误，而不是 `?? ''`。

### C-04【中｜功能缺口/AI 可用性】没有空间列表命令，agent 无法仅靠 CLI 发现空间 key

- 位置：`cli/src/args.js:40-63` 命令表无 `spaces`；`cli/src/help.js:8-20` 命令列表无空间命令；后端已有 `GET /api/spaces`（`src/main/java/com/zhixu/kb/space/SpaceController.java:34-44`，返回 `{spaces:[{id,publicId,name,...,myRole}]}`）。
- 证据：
  - `node cli/bin/kb.js spaces --json` → `{"ok":false,"error":{"code":"USAGE","message":"未知命令 spaces。运行 kb --help 查看用法","status":0}}` exit 1。
  - `kb page list --space 4` 需要预先知道空间 key；`search` 结果含 `spaceId`/`spaceName` 但不含 `spacePublicId`（真实 `search` 输出实测字段：`id,publicId,title,icon,updatedAt,spaceId,spaceName,spaceIcon,updatedBy,excerpt`）；`page list` 结果不含空间字段；只有 `page get` 返回 `spacePublicId`；新空间或空空间的发现只能靠外部知识（如用户告知 4）或网页。
- 影响：PRD 2.2 明确空间管理是非目标，但“列出可访问空间”不是管理操作（后端只读接口已存在）；当前对 AI agent 而言，从零发现“该在哪个空间列页面/建页”缺少一步。属于 v1 范围选择，可能是产品有意裁剪；记录为待决策点而非明确 bug。

### C-05【中｜文档/交付证据】README 声明的真实后端 E2E artifacts 未纳入仓库（且被 .gitignore 忽略）

- 位置：`cli/README.md:157`；`.gitignore:3`；`git ls-files cli` 无 `artifacts`。
- 证据：见 B.5 第 1 条（`ls cli/artifacts` 不存在；主仓库有但被忽略；`git show --stat 1d54746` 无）。
- 影响：交付声明“真实后端验证脚本、脱敏日志、报告”在克隆/其他 worktree 中不可复现、不可审计；CI 无从执行；评审者看到的只是主仓库本地文件（且不在提交历史里）。PRD §12 要求“自动化验证至少覆盖 AC-01～AC-34”，目前仓库内既无 E2E 脚本也无覆盖全部 AC 的自动化。

### C-06【中｜测试缺口】自动化测试仅 29 项且全部为 stub/单元测试，多条核心命令无成功路径测试

- 位置：`cli/test/*.test.js`（656 行）；`cli/package.json:11`。
- 证据：B.1/B.4 已列；具体缺失：`page get` 成功（`pages.js:32`）、`page list`（`:53`）、`page create`（`:76`，含 `--parent`/`--content-file`）、`page update` 只改正文与 409 冲突（`:111`）、`comment list`（`comments.js:6`）、`comment delete` 成功（`:60`）、`--content-file` 全部、30s 超时与非 JSON 错误响应、`KB_SERVER` 优先级、`npm link`、`login` 真实后端流程、`AC-31` 全命令 JSON 矩阵、`AC-33` token 扫描、`AC-34` `</dev/null` 均无仓库自动化。
- 影响：后续重构/接口变化很容易破坏未覆盖路径；本次审查只能靠即时手工 stub/只读探测补齐证据，无法在仓库内回归。

### C-07【低｜参数解析】以 `-` 开头的选项值被拒绝，Markdown/列表正文容易踩坑

- 位置：`cli/src/args.js:173-183`：`if (next === undefined || next.startsWith('-')) throw usageError('选项 ${rawName} 缺少值')`。
- 证据：

  ```text
  $ node cli/bin/kb.js comment add p1 --body '-dash' --json      （临时 HOME）
  {"ok":false,"error":{"code":"USAGE","message":"选项 --body 缺少值","status":0}}
  exit=1
  $ node cli/bin/kb.js comment add p1 --body='-dash' --json
  {"ok":false,"error":{"code":"AUTH","message":"未找到访问令牌，请先运行 kb login，或设置 KB_TOKEN","status":401}}   （解析通过）
  ```

- 影响：AI 生成以 `- ` 开头的列表型评论/正文时，使用 `--body "- ..."` 会报“缺少值”；README/帮助未提示可用 `--body="- ..."`（`=` 形式可绕过）。另外 `--content` 为 `-`（stdin 约定）也不被支持。低风险但不符合直觉。

### C-08【低｜参数解析】命令级选项不能放在子命令/根命令之前

- 位置：`cli/src/args.js:69-82,84-91,97-126`：`identifyCommand` 的 `findFirstNonOption` 只跳过全局选项的值，不识别命令级选项；`commandDefinition` 只认第一段关键字。
- 证据：

  ```text
  $ node cli/bin/kb.js page --space 4 list --json
  {"ok":false,"error":{"code":"USAGE","message":"未知命令 page 4。运行 kb help page 查看用法","status":0}}   exit=1
  $ node cli/bin/kb.js --limit 1 search x --json
  {"ok":false,"error":{"code":"USAGE","message":"未知命令 1。运行 kb --help 查看用法","status":0}}   exit=1
  ```

- 影响：全局选项可前后放置（`--json --server ... search` 实测成功，`args.test.js:5-29`），但 `--space`/`--limit` 等命令选项位置受限；帮助写“全局选项可放子命令前或后”，未明确命令选项位置。报错信息（“未知命令 page 4”）也会让 agent 误解。

### C-09【低｜健壮性/错误输出】输出管道关闭时出现未捕获 EPIPE 堆栈

- 位置：`cli/src/output.js:5-28` 直接写 `context.stdout/stderr`，`cli/bin/kb.js:5` 无流错误处理。
- 证据（真实后端只读，输出接 `head`）：

  ```text
  node:events:505
      throw er; // Unhandled 'error' event
  Error: write EPIPE
      at WriteWrap.onWriteComplete ...
      at emitErrorNT ...
  ```

- 影响：常见于 `kb page get huge | head` 或调用方提前关闭管道；输出包含 Node 堆栈（虽不含 token），进程以未处理异常结束，与“错误不输出堆栈”的安全/整洁目标不一致。低风险。

### C-10【低｜文档一致性】`login` 普通文本文案字段顺序与 PRD 示例相反

- 位置：`cli/src/commands/auth.js:134` vs `docs/PRD/kb-cli.md:260`。
- 证据：代码 `已登录 ${displayNameOf(user)}（${usernameOf(user)}）`，PRD 示例 `已登录 admin（张小龙）`（用户名的位置相反）。
- 影响：人类可读输出不保证稳定（PRD 6.3），但若有脚本/验收按示例匹配会不一致；低。

### C-11【低｜文档/报告】主仓库 e2e-report 与当前 PRD 不一致

- 位置：主仓库 `cli/artifacts/e2e-report.md`（未跟踪）「实际接口与 PRD 差异」 vs `docs/PRD/kb-cli.md:457`。
- 证据：见 B.5 第 2 条（报告说 PRD 预期 revision 0，PRD 已写实测为 1）。
- 影响：报告未随 PRD 更新，若作为交付附件会误导评审；且该文件不在仓库内。

### C-12【低｜文档】PRD 状态行、根 README 未同步

- 位置：`docs/PRD/kb-cli.md:4`（仍写待确认第 10 节三项）；根 `README.md`（无 CLI 入口说明，`grep` 证据见 B.5 第 5 条）。
- 影响：新人/AI 按根 README 找不到 CLI；PRD 状态易误读为未决策。低。

### C-13【低｜错误语义/边界】非 JSON 的 2xx 响应把 `status:200` 标为 `NETWORK`；超时路径无测试

- 位置：`cli/src/http.js:50-56`、`:43`。
- 证据：本次 stub 对 `GET /api/pages/by-key/html` 返回 `200 text/html`：`{"ok":false,"error":{"code":"NETWORK","message":"服务返回了无法解析的响应","status":200}}` exit 6。PRD 6.4 规定“响应不是 JSON”归 NETWORK（符合），但 `status:200` 与 `ok:false`/`NETWORK` 组合对只看 status 的调用方有歧义；30 秒超时只有源码 `setTimeout(..., this.timeoutMs)`，未等待实测。
- 影响：低；建议文档说明或测试覆盖。

### C-14【低｜安全/边界】读取配置时只收紧文件权限（0600），不检查/收紧 `~/.kb` 目录权限；非 POSIX 平台无降级提示

- 位置：`cli/src/config.js:32-50` 只 `stat(file)` 与 `chmod(file, 0o600)`；`writeConfig` 才 `mkdir/chmod(directory, 0o700)`（`:74-79`）。
- 证据：源码引用；本次验证了文件 644→600，但没有构造目录 0755 的测试；`config.test.js` 只验证写入后的目录 700。PRD F-07 只要求目录创建 0700 与文件 0600，读取收紧只针对文件；C-10 要求非 POSIX 平台“无法保证时明确提示限制”，代码无平台检测分支。
- 影响：低（若目录权限被外部改宽，token 文件本身仍 600）；非 POSIX 行为为**推断**（本机 macOS 支持 POSIX 权限，未在 Windows 验证）。
- **推断**：在权限位不生效的平台上，`stat.mode & 0o777` 与 `chmod` 的结果取决于 Node 模拟实现，CLI 不会主动提示限制；此结论未实测。

### C-15【低｜健壮性】配置文件损坏时 `logout` 无法清除本地 token，只能手工删除文件

- 位置：`cli/src/config.js:116-131`（`clearStoredToken` 先 `readConfig`）→ `:59-64` JSON 解析失败抛 `usageError`。
- 证据（源码推导，本次未单独运行）：`logout` 在 `auth.js:162` 调 `clearStoredToken`，若 `~/.kb/config.json` 是损坏 JSON，会以 USAGE 退出 1 且不会删除/重写文件。`config.test.js:55-67` 只测损坏配置报 USAGE，不测 logout 恢复路径。
- 影响：低；用户需手动删除 `~/.kb/config.json`。

### C-16【低｜信息/边界】`search --limit` 仅本地截断，服务端仍固定拉取最多 50 条

- 位置：`cli/src/commands/search.js:24-25`（请求不带 limit，返回后 `slice(0, limit)`）；后端 `src/main/java/com/zhixu/kb/home/HomeController.java` `/search` `LIMIT 50`。
- 证据：源码；真实 `search` 未带 limit 时返回可多于 20 条（本次 `search '知识库'` 默认模式输出多行；`--limit 1` 输出 1 条），说明是本地截断。
- 影响：默认 20 条、上限 50 条符合 PRD 8.1（不做分页拼接）；只是带宽/解析成本固定为最多 50 条，无 `--offset`/分页续读能力。对 AI agent 来说，超过 50 条命中无法通过 CLI 获取后续结果。低（PRD 明确不做分页）。

### C-17【低｜可观测性】无版本、无自检、无调试日志、无结构化错误码文档输出

- 位置：`cli/package.json:3` 有 `version: "1.0.0"`，但 `args.js` 无 `--version`；无 doctor/schema；`main.js` 无调试开关。
- 证据：

  ```text
  $ node cli/bin/kb.js --version
  USAGE: 未知选项 --version    exit=1
  $ node cli/bin/kb.js doctor --json
  {"ok":false,"error":{"code":"USAGE","message":"未知命令 doctor。运行 kb --help 查看用法","status":0}}  exit=1
  ```

- 影响：agent/运维无法确认当前 CLI 版本与目标服务端版本是否匹配，排障只能靠错误 message。低（PRD 未要求）。

### C.x 推断（未实测，单独列出）

- **推断**：`page update` 自动读取 revision 的两步流程存在 read→PUT 窗口，但服务端 revision 校验会以 409 兜底（`pages.js:128-149`；PRD §5.4 第 5 点）；本次未在高并发下实测竞态，仅依据源码与 stub 409 行为。
- **推断**：主仓库 PATH 上的 `kb` 与 worktree 代码目前一致（`diff -rq` 除 artifacts 外无差异），因此本报告对代码行为的结论适用于 PATH 上的 `kb`；若主仓库后续有改动，两者会漂移，本 worktree 未执行 `npm link` 无法直接验证“本 worktree 安装后运行”。
- **推断**：`e2e-report.md` 可能是作者有意留在本地 `.gitignore` 的验证产物；但 README 明确把它写成仓库内交付文档，对读者而言仍是不一致。

---

## D. AI-agent 技术视角的观察（仅陈述可验证现状事实）

> 以下每项只写现状事实 + 证据，不评分、不下“适合/不适合”的最终结论。

### D.1 帮助文本是否自描述

- 事实：`kb --help` 列出 11 个业务命令 + `help`、全局选项、默认服务地址优先级、示例、HTML 说明，exit 0，不读配置不联网（`help.js:3-37`；`cli.test.js:436-462`）。子命令帮助通过 `kb help page` / `kb page --help` / `kb comment add --help` 提供；`help page` 同时给出 page 四个子命令用法、pageKey/spaceKey 说明与示例；`help comment` 同理。
- 缺口：根帮助中 `page list`/`page create` 等不显示必需参数（需再查子帮助）；没有 `--version`；没有机器可读的 schema/command manifest；`--json` 说明仅“输出机器可读 JSON 信封”，未在帮助中列出各命令 `data` 字段（字段见 README 但非机器可读）。
- 证据：`node cli/bin/kb.js --help`（完整输出见本次实测，含 `login`..`comment delete`、全局选项、示例）；`node cli/bin/kb.js help page` 输出；`node cli/bin/kb.js page list --space 4` 缺 --space 报 `USAGE`，但帮助根行只写 `page list`。

### D.2 空间 key / 页面 key 如何被 agent 发现

- 空间 key：没有 `spaces` 命令（C-04）；`search` 输出有 `spaceId`（数字）和 `spaceName`，没有 `spacePublicId`（真实输出实测）；`page list --space` 接受空间公开 key 或数字 ID（PRD 5.2，后端 `access.idByKey` 同时支持），agent 可从 `search` 拿到 `spaceId` 后传给 `--space`，但空空间/无搜索结果时无法发现。`page get` 返回 `spacePublicId`（本次真实输出 `spacePublicId:"oD3UNjIdGR2H1P0UI5rqaP"`）。
- 页面 key：`search` 输出 `publicId`；`page list` 输出每页 `publicId`（与 `id`、`parentId`、`position`）；`page get` 接受公开 key 或数字 ID（实测 `page get 12` 与 `page get iIyADTwqS4WN5Tc6wpMm2x` 均成功；`pages.js:39` 原样 `encodeURIComponent`）。
- 评论 key：`comment list` 输出 `publicId`；`comment add` 返回 `publicId`；`comment delete` 接受公开 key（后端也支持数字 id，`PageController.commentIdByKey`）。
- 父页面：`page create --parent <pageKey>` 需要先 GET 父页解析数字 `id`（`pages.js:88-98`）；父页 `pageKey` 发现依赖 `search`/`page list`。

### D.3 输出字段稳定性

- 事实：`--json` 成功为 `{"ok":true,"data":...}` 单行、末尾换行；错误为 `{"ok":false,"error":{"code","message","status"}}` 写 stderr，stdout 空（`output.js:5-28`；`cli.test.js` 多个用例断言）。`page get`/`page list`/`search`/`comment list` 的 `data` 保留服务端字段名，不做重命名（`pages.js:41,63,73`、`search.js:25-26`、`comments.js:15`）；`page create`/`page update`/`comment add`/`comment delete` 直接透传服务端响应体（`pages.js:107-108,150-151`、`comments.js:56-57,69`）。
- 证据：真实 `whoami` 返回 `user` 含 `id,username,name,role,department,active,admin`；真实 `search` 结果字段 `id,publicId,title,icon,updatedAt,spaceId,spaceName,spaceIcon,updatedBy,excerpt`；真实 `page list` 每项 `id,publicId,parentId,title,icon,position`；真实 `page get` 24 个字段（含 `favorite,likeCount,likedByMe,likers,ancestors,myRole,collabVersion,engagementVersion,...`）。这些是服务端响应透传，服务端字段变化会直接反映到 CLI JSON；CLI 自己只新增/包装 `{page}`, `{pages}`, `{results}`, `data` 透传等。文本模式明确不承诺稳定（PRD A-09；README 103）。
- 风险事实：`page create` 成功 `data` 完全取决于服务端响应（stub 下可出现 `parentId` 等额外字段，见 B.5 第 6 条）；`comment delete` 若服务端返回 204 空体则 `result.data` 为 `null`，`emitSuccess` 的 JSON 会只有 `{"ok":true}` 而无 `data` 字段（`http.js:49-67` 对空响应体返回 `data:null`；`output.js:7`；此为源码推导的边界，当前后端返回 `{ok:true}` 实测正常）。

### D.4 正文是 HTML 还是 Markdown

- 事实：**HTML**。`page get` 原样返回服务端清洗后的 HTML；`page create/update` 的 `--content`/`--content-file` 也是 HTML，不做 Markdown 转换（`help.js:29,42,58`、`README.md:86`、PRD A-03/Q2 建议 A）。
- 证据：真实 `page get iIyADTwqS4WN5Tc6wpMm2x --json` 的 `content` 长度 44761，开始为 `"<h1>知序迭代 · 更新计划</h1><p>目标：..."`；`page update` 请求体把从 GET 取到的 HTML 原样放回 `content`（`pages.js:137-147`；`cli.test.js:272-277` 断言 `<p>keep-body</p>` 原样发出）。
- 对 agent 的影响事实：agent 直接读到的正文含 HTML 标签；没有 `--format markdown`、没有正文摘要/纯文本选项（搜索的 `excerpt` 是服务端去标签后的纯文本片段，实测 `excerpt` 为不带标签的摘要；`page get` 无 `plainText` 字段）。不存在本地 HTML→Markdown 或 Markdown→HTML 转换工具/命令。

### D.5 返回体是否全量 / 有无分页或截断

- 事实：
  - `page get`：全量 `content`，不截断（真实 44761 字符完整返回；`pages.js:37-50` 无长度处理）。
  - `search`：服务端最多返回 50 条（`HomeController` `/search` `LIMIT 50`），CLI 默认本地截断为 20 条、`--limit` 1..50（`search.js:6-14,25`）；无 `offset`/`page`/游标参数，超过 50 条无法翻页。
  - `page list`：返回空间内全部未删除页面扁平数组（真实空间 4 为 29 项），无分页参数，无正文（`pages.js:59-73`）。
  - `comment list`：返回服务端组装的根评论+`replies` 全量结构（`comments.js:11-15`），无分页参数；本次真实空评论页只验证了空数组结构与 `engagementVersion/likers/likeCount/likedByMe`。
- 证据：真实输出见 B.3 F-08/F-09/F-10/F-13；源码行号如上；README 65 行“只做本地截断”。

### D.6 dry-run / 幂等 / 批量

- 事实：**均无**。
  - 无 `--dry-run`/`--preview`/`--diff`（`args.js:10-38` 选项表无；任何命令未知选项报 USAGE）。
  - 无批量参数（如多 `--page`/多文件/批量导入）；每次调用只操作一个页面/评论/查询。
  - 幂等性：`page create`、`comment add` 每次执行都新建资源，无幂等键/`if-exists`（`pages.js:100-106`、`comments.js:49-55`）；`page update` 未给 `--revision` 时先 GET 再 PUT，但成功会递增 revision，重试同一命令会再次写入（非幂等），并发由 409 兜底；`comment delete` 重复删除第二次会 404（服务端）。
  - 写操作不自动重试（`http.js:33` 单次 `fetch`，无重试循环；PRD A-08）。
- 证据：源码引用；`cli.test.js:234-282`（update）、`:284-310`（comment add）。

### D.7 `--version` / schema / doctor

- 事实：均未实现。`kb --version` → `USAGE: 未知选项 --version` exit 1；`kb version --json`、`kb doctor --json`、`kb schema --json` 均 `USAGE: 未知命令 ...` exit 1（本次实测）；`cli/package.json:3` 有 `version: "1.0.0"` 但未在任何命令/帮助输出中展示；无 `/api` 版本探测或 `/api/health` 自检命令。
- 影响事实：agent 无法自描述版本，也无“检查配置+连通性+权限”的一键诊断（需组合 `whoami` 与 `page list` 等）。

### D.8 读命令是否重试

- 事实：**不重试**。`ApiClient.request` 只调用一次 `fetchImpl`（`http.js:33-40`），无重试/退避逻辑；`AbortController` 超时 30 秒（`http.js:28-29,43`）。PRD A-08 明确读命令也不自动重试。网络失败/超时立即以 6 退出（实测断网 → exit 6 `NETWORK/0`）。
- 证据：`http.js` 全文 88 行；`cli.test.js:416-428`。

### D.9 错误 message 是否可操作

- 事实（抽样）：
  - 可操作较好：本地缺凭据 `未找到访问令牌，请先运行 kb login，或设置 KB_TOKEN`（真实实测）；未知命令/帮助主题 `...运行 kb --help 查看用法`；空参数/互斥/limit 越界都说明原因（`--limit 必须在 1..50 之间`、`--content 与 --content-file 不能同时使用`、`无法读取 --content-file 文件：<path>`）。
  - 服务端 message 透传（`error.message` 取服务端 `error` 字段，`http.js:3-8`、`errors.js:42-51`）：真实 404 `页面不存在`、401 `访问令牌无效、已过期或已撤销`、401 `访问令牌格式无效`、400 `父页面不在目标空间`、403 `只读访问令牌不能修改内容`（stub/后端文案）等；对“下一步怎么做”的指引依赖服务端文案，CLI 不再补充。
  - 较弱：网络失败只给 `无法连接知识库服务` / `请求超时（30 秒）`，不含目标 server 地址；非 JSON 响应 `服务返回了无法解析的响应`；本地配置错误 `本地配置文件不是有效 JSON` 不含路径；`logout` 失败/损坏配置无恢复建议；403 权限不足时没有“换 token/联系管理员”等提示。
- 证据：以上命令实际输出与源码 `runtime.js:54`、`errors.js:11-19`、`http.js:43-44,54-55`。

### D.10 非交互支持

- 事实：
  - 除 `login` 外所有命令不读 stdin、不弹确认（`pages.js`、`comments.js` 无 readline/confirm；`args.js` 无交互）。实测 `page update ... </dev/null` 与 `comment delete ... </dev/null` 在 stub 上直接完成 exit 0（F-22/AC-34）。
  - `login` 密码来源 `--password` > `KB_PASSWORD` > 隐藏输入（`auth.js:8-61`）；TTY 下 raw mode 隐藏输入，非 TTY 下从 stdin 读第一行。`login --username admin --server http://localhost:8765 --json </dev/null`（无 KB_PASSWORD）→ `{"ok":false,"error":{"code":"USAGE","message":"缺少密码；可使用 KB_PASSWORD 或交互式输入","status":0}}` exit 1（本次实测），不会挂起。
  - 普通输出无颜色/进度/ANSI（`output.js` 纯 `write`；实测输出为纯文本/JSON）。
- 证据：上述实测输出 + 源码。

### D.11 凭据优先级与安全

- 事实：
  - 优先级：`--server` > `KB_SERVER` > 配置 > 默认 `http://localhost:8765`（`runtime.js:10-36,48`；AC-08 实测）；`--token` > `KB_TOKEN` > 配置（`runtime.js:41-51`；`cli.test.js:173-195`；AC-07 实测）。覆盖值不写回配置（实测配置保持原值；`cli.test.js:193-195`）。
  - 存储：`~/.kb/config.json`，目录创建 0700、文件 0600、同目录临时文件+`rename`、临时文件 `wx`/0600、写后 `chmod`（`config.js:69-114`；`config.test.js:21-38`）。读取发现权限非 0600 自动 `chmod 0600`，失败则 `USAGE`（`config.js:43-50`；AC-11 实测 644→600）。
  - 不泄露：本次所有真实探测与 stub 输出中未出现真实 token；代码无打印 token/Authorization/Cookie/密码的位置（`auth.js:131-135,149-153,168` 只输出 user/server；`http.js` 不记录请求头）；`cli.test.js:129-130,155,372` 断言 token 不入 stdout/stderr。
  - 风险事实：
    - `--token` 和 `--password` 会出现在进程参数/`ps` 中，帮助文本已提示优先 `KB_PASSWORD`/交互（`help.js:88`、`README.md:139`）；`KB_TOKEN`/`KB_PASSWORD` 在进程环境中同样可被同用户进程读取（通用环境变量风险）。
    - CLI 允许 `--server http://`（明文 HTTP）且自定义 server 可任意；Bearer token 会发送到调用方指定的 server（`http.js:25`），无“非 localhost 明文 HTTP 警告/拒绝”机制（默认 `http://localhost:8765` 为明文回环）。PRD 未要求阻止。
    - 配置文件只校验 token 为小写 64 位十六进制（`config.js:8,14-16,22-24`、`runtime.js:56-58`）；后端 `AuthService` 用 `HexFormat.of().formatHex` 生成小写十六进制，当前匹配；未来若服务端更换 token 格式，CLI 会本地拒绝（`访问令牌格式无效`），不会发送。低风险耦合。
    - 服务地址校验拒绝内嵌凭据、非 http(s)、query/hash（`server.js:15-23`；`server.test.js:30-40`）。
    - 配置目录本身权限未在读取时收紧（C-14）；损坏配置无法 logout（C-15）。
    - 本次审查中真实 `~/.kb/config.json` 仅只读引用（token 通过临时环境变量传给 `node cli/bin/kb.js`），未修改；`HOME=$(mktemp -d)` 隔离的所有配置操作发生在临时目录。

### D.12 退出码映射

- 事实：固定映射 0 成功/帮助；1 USAGE；2 AUTH；3 FORBIDDEN；4 NOT_FOUND；5 CONFLICT；6 NETWORK；7 BAD_REQUEST（`errors.js:1-9`，`README.md:121-130`）。实现：HTTP 400→7、401→2、403→3、404→4、409→5、其余非 2xx（含 5xx/3xx/418）→6 且保留 `status`（`errors.js:42-51`；`http.js:59-61`）；本地用法/配置错误 1；本地缺凭据/格式无效 2（`status:401`）；网络/超时/非 JSON 6（status 0 或原始 HTTP status）。
- 实测证据：真实后端 404→exit 4、无效 token→exit 2、缺凭据→exit 2、断网 `127.0.0.1:9`→exit 6、参数错误/未知命令→exit 1；stub 覆盖 400→7、403→3、409→5、500→6（`cli.test.js:328-354` 及本次 stub 输出）；未知 HTTP 状态 418→NETWORK 且 `status:418`（`cli.test.js:430-434`）。
- 边界事实：普通文本模式不输出错误码前缀（除 USAGE 外，`output.js:25`），agent 必须用 `--json` 才能稳定取 `error.code`（与 README 101-103、PRD A-09 一致）。非 JSON 2xx 响应 `status` 为 200 而 code 为 NETWORK（C-13）。

### D.13 其他与 agent 调用相关的现状事实

- **命令选项位置**：全局选项可在命令前后（`--json --server ... search` 实测 exit 0；`args.test.js:5-29`），命令选项仅在子命令之后可用（C-08 实测报错）。
- **以 `-` 开头的值**：位置参数需 `--`（如 `search -- -abc`，本次实测被解析为位置参数；若同时把 `--token` 放 `--` 之后会被当位置参数而缺 token → AUTH）；选项值以 `-` 开头被拒，需 `--opt=value`（C-07）。
- **环境隔离**：所有路径依赖 `HOME`（`os.homedir()` 可被 `HOME` 覆盖，`config.js:10-12`、`main.js:36`），可安全隔离；本次全部用临时 HOME。
- **安装门槛**：无第三方运行时依赖，Node 18+ 即跑（`package.json:13-15`）；但 worktree 未 link，PATH 的 `kb` 指向主仓库（A.4），agent 如果直接调 `kb` 会跑到另一个 checkout，存在版本漂移风险。
- **可测试性**：`main(argv, overrides)` 支持注入 `home/env/stdout/stderr/stdin/fetchImpl`（`main.js:26-44`），便于无网络单测；但真实后端集成脚本未入库（C-05）。
- **性能/时延**：本次未做耗时基准测量（证据局限之一）；`page get` 正文可达 44KB+（实测 44761 字符），默认全量输出到 stdout，对 agent 上下文长度是直接成本；`search` 默认最多 20 条、每条 `excerpt` 约 120 字符（后端 `HomeController.excerpt`）。

---

## E. 证据局限

1. **未对真实后端执行写操作**：按任务边界，未在真实后端运行成功的 `login`（创建 PAT）、`page create`、`page update`、`comment add`、`comment delete`。因此 AC-05 的登录成功落盘、AC-12 的新建页面后搜索、AC-19～AC-25、AC-27～AC-30、AC-33 的写路径与冲突，以及 F-23 的“创建/更新后真实 get/list 可观察”**只由本地 stub 实测 + 主仓库 e2e-report 的文字声明支撑，没有本次可复现的真实后端证据**。唯一对真实后端做的非 GET 请求是带错误密码的 `login`（返回 401、未创建资源，验证了 AC-06 失败路径）。
2. **未在真实后端创建只读 token / 第二 write token**：AC-07 未按“网页个人中心新建 T2”执行（需要网页会话写操作），仅用现有 token 与无效 token 验证了优先级；AC-30 的只读 token 403 仅由 stub 测试（`cli.test.js:376-401`）覆盖，未用真实只读 PAT 复现。
3. **AC-16（最近访问不被 CLI 污染）未在网页核对**：只验证了源码 `?sync=true` 与测试中对 page update 的 GET URL 断言；没有操作/刷新网页首页比较“最近访问”时间（涉及网页交互与用户数据）。
4. **30 秒超时未实际等待**：`http.js:29` 源码有 AbortController + 30s；实际等待 30s 成本高且 stub 无法验证真实网络超时，未测；仅测了断网（连接失败立即 NETWORK）与非 JSON 响应。
5. **“无法 chmod 收紧权限则拒绝”分支未复现**：本机为文件所有者，644→600 总是成功（AC-11 实测成功）；无法构造 chmod 失败的场景（如只读挂载/非 owner），该分支仅有源码 `config.js:46-49`。
6. **`npm link` 未在 worktree 执行**：执行会修改全局 npm 链接、影响其他使用方；本机已存在指向主仓库的全局链接，本次仅记录现状并用 `node cli/bin/kb.js` 运行 worktree 代码。worktree 的 `npm link` 安装路径未经本次实测（仓库有 `bin` 声明；主仓库同类安装已存在）。
7. **artifacts 无法独立核验**：`cli/artifacts/` 在 worktree 中不存在；主仓库存在同名文件但未跟踪、被 `.gitignore` 忽略，无法与提交历史核对、不能确认其脚本/日志与当前代码 `1f53f61` 是否一致（报告日期 2026-12-14，当前 HEAD 含后续画板/快捷方式等提交；CLI 源码自 `1d54746` 后无提交，但环境/后端接口可能有变化）。本次只读取了主仓库 `e2e-report.md` 文本作为背景说明，未将其当作独立验证通过证据。
8. **真实后端账号差异**：本机 `~/.kb/config.json` 对应用户为 `zhangwenzheng`（系统管理员），不是 PRD A-02 的演示账号 `admin`。本次真实探测以该用户身份只读进行；`admin` 账号下的行为（尤其权限差异）未复现。
9. **AC-31/AC-33 全矩阵未完整执行**：未把同一 token T 跑遍 login/whoami/get/404/409/断网并做 `grep -F "$T"` 扫描；本次对实际运行过的输出目视/命令确认未出现真实 token（且命令中未打印），并依赖测试中断言。未对真实后端 `page get` 的 44761 字符正文做完整 token 子串自动扫描。
10. **未验证同步 CLI（zhixu-sync）的运行时行为**：worktree 无 `sync/node_modules`，且任务只要求定位；`sync/README.md`、`sync/package.json`、`sync/src/cli.ts` 与关键行 `sync/src/login.ts:106` 为只读源码/文档证据，未运行 `tsx`。
11. **未验证非 POSIX 平台权限行为**：本机 macOS 支持 POSIX 权限；C-14 中关于 Windows/无权限位平台的结论明确标为「推断」，未实测。
12. **性能未测量**：未记录命令端到端耗时（除测试框架显示 29 项共约 224ms，仅单测耗时）；未压测大页面/大量评论/搜索 50 条场景。
13. **本次只新建了本文件**：审查过程未修改 `cli/`、`sync/`、`docs/PRD/`、`docs/skills/`、`README.md` 或 `~/.kb/`；临时 stub server（端口 18765）与临时 HOME/文件均位于 `/tmp` 系统临时目录，已在结束时停止并删除（含测试时复制到临时 HOME 的配置副本）。

---

## 工作区改动自查

> 写入本文件后执行 `git status --short` 核对，结果见交接回报；预期唯一改动为新增未跟踪文件 `docs/reviews/kb-cli-audit.md`。
