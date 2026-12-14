# 知序知识库 CLI（`kb`）

`kb` 是知序知识库的终端客户端，用于搜索、读取页面、创建/更新页面和管理评论。它只调用现有 `/api`，权限、HTML 清洗和评论作者权限仍由服务端判定。

## 环境与安装

- Node.js 18+
- 仓库内安装，不发布 npm 包
- 无第三方运行时依赖

```bash
cd cli
npm link
kb --help
```

`npm link` 后终端可直接运行 `kb`。如需移除本地链接，可执行 `npm unlink -g zhixu-kb-cli`。

## 登录与配置

```bash
# 推荐：密码通过环境变量传入
KB_PASSWORD=admin123 kb login --server http://localhost:8765 --username admin

# 也可交互式隐藏输入
kb login --server http://localhost:8765 --username admin

kb whoami
kb logout
```

默认服务地址为 `http://localhost:8765`。`http://host` 与 `http://host/api` 会规范化为同一 API 根地址。

配置保存在 `~/.kb/config.json`：

- 目录权限 `0700`
- 文件权限 `0600`
- 用同目录临时文件加 `rename` 原子替换
- 保存 `server` 和 write token，不保存用户名、密码或 Cookie

`login` 会创建名为 `kb-cli`、scope 为 `write` 的 PAT，临时网页会话在创建令牌后立即注销。`logout` 按 Q1-A 只清除本地 token，**不会撤销服务端令牌**，结果会明确返回 `revokedOnServer:false`。

## 凭据优先级

| 配置 | 优先级 |
| --- | --- |
| 服务地址 | `--server` > `KB_SERVER` > 配置文件 > `http://localhost:8765` |
| 访问令牌 | `--token` > `KB_TOKEN` > 配置文件 |

命令行或环境变量覆盖只对当前进程生效，不写回配置。

## 命令

全局选项 `--server`、`--token`、`--json`、`--help` / `-h` 可放在子命令前或后。

### 搜索

```bash
kb search "发布流程"
kb search "发布流程" --limit 10 --json
```

- 空白查询在本地拒绝。
- 默认返回前 20 条，`--limit` 范围 `1..50`，只做本地截断。
- 没有命中是成功，结果为空数组。

### 页面

```bash
kb page get <pageKey> --json
kb page list --space 4 --json
kb page create --space 4 --title "运行手册" --content "<p>正文</p>" --json
kb page create --space 4 --title "子页面" --parent <pageKey> --json
kb page create --space 4 --title "从文件创建" --content-file ./content.html --json
kb page update <pageKey> --title "新标题" --json
kb page update <pageKey> --content "<p>新正文</p>" --json
kb page update <pageKey> --title "严格更新" --revision 42 --json
```

- `page get` 固定请求 `sync=true`，不会制造“最近访问”记录。
- `page list` 返回空间内未删除页面的扁平列表，不返回正文。
- `page create` 的标题去空白后不能为空；正文默认为空串。
- `page update` 至少提供标题或正文之一。未提供的字段会用当前页补齐；`icon` 不发送，由服务端保留。
- 未给 `--revision` 时会先读取当前 revision；显式 revision 用于并发控制。409 不会重试。
- `--content` 与 `--content-file` 互斥；文件按 UTF-8 读取。
- `--content` 和读取到的 `content` 都是 HTML，不做 Markdown 转换。

### 评论

```bash
kb comment list <pageKey> --json
kb comment add <pageKey> --body "收到" --json
kb comment add <pageKey> --body "同意" --reply-to <commentKey> --json
kb comment delete <commentKey> --json
```

- 正文会去前后空白，纯空白正文在本地拒绝。
- `--reply-to` 会作为请求体 `parentPublicId` 发送。
- `comment delete` 不读取评论，也不等待确认输入。

## JSON 输出

机器消费者应始终使用 `--json`；普通文本输出不承诺字段稳定。

成功时 stdout 只有一个 JSON 对象、一个换行，stderr 为空：

```json
{"ok":true,"data":{}}
```

失败时 stdout 为空，stderr 只有一个 JSON 对象：

```json
{"ok":false,"error":{"code":"NOT_FOUND","message":"页面不存在","status":404}}
```

`help` 固定输出纯文本，不使用 JSON 信封。

## 退出码

| 退出码 | 错误码 | 含义 |
| --- | --- | --- |
| 0 | — | 成功，包括帮助 |
| 1 | `USAGE` | 本地参数、必填项、互斥项、文件读取、配置写入/权限错误 |
| 2 | `AUTH` | 无凭据、token 无效/过期/撤销、登录密码错误 |
| 3 | `FORBIDDEN` | 权限不足，或只读 token 执行写操作 |
| 4 | `NOT_FOUND` | 页面、空间或评论不存在 |
| 5 | `CONFLICT` | 页面 revision 冲突 |
| 6 | `NETWORK` | 连接失败、30 秒超时、5xx、非 JSON 或其他无法归类的 HTTP 状态 |
| 7 | `BAD_REQUEST` | 服务端拒绝请求参数（HTTP 400） |

## 安全

- CLI 不输出 token、密码、Cookie、Authorization 头或请求堆栈。
- 不把密码或 Cookie 写入磁盘。
- 读取到权限过宽的配置文件时会自动收紧为 `0600`；无法收紧则拒绝使用。
- 不自动重试写操作，避免重复创建页面或评论。
- 帮助命令不读取凭据，也不访问网络。
- `--password` 可能出现在进程列表中；优先使用 `KB_PASSWORD` 或交互输入。

## 限制

- 不提供页面删除/恢复/移动、版本历史、附件、画板、成员管理或令牌管理。
- 不提供评论编辑、点赞、@提及、锚点或图片。
- 不把 Markdown 转换为 HTML。
- `logout` 只清本地凭据；服务端 PAT 需到网页个人中心撤销。
- 服务端返回的 `content` 是清洗后的 HTML，可能与输入不完全逐字相同。

## 开发与测试

```bash
npm test
```

测试使用 `node:test` 和本地 HTTP stub，覆盖参数解析、服务地址规范化、配置权限/原子写、登录流程、JSON 信封、退出码映射、页 update 合并和评论回复 payload。

真实后端验证脚本与脱敏日志见 `artifacts/e2e-real.sh`、`artifacts/e2e-real.log`，结论和接口差异见 `artifacts/e2e-report.md`。
