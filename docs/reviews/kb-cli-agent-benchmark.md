# AI agent 友好的 CLI：外部基准与评估标准

> 文档类型：外部调研与评估 rubric（不包含对本项目 `kb` CLI 的任何评价或打分）
> 调研/取证日期：2026-12-18
> 目标读者：产品经理、CLI 维护者、负责评测的执行者

## 0. 研究范围、问题与约定

### 本次要回答的问题

1. 对 AI 编程助手（agent）而言，“适合 agent 调用”的 CLI 应具备哪些可观察的行为特征？
2. 这些特征的外部依据是什么（官方工程博客、官方 CLI 文档、社区规范），哪些是已确认事实、哪些是本文的推断？
3. 主流开发者 CLI 已经有哪些经过文档确认的 agent 友好做法，可作为参考基准？
4. 如何用一套统一的 rubric 对一个 CLI 做黑盒评分与取证？
5. CLI + 技能文档（如 `SKILL.md`、`AGENTS.md`、`llms.txt`）与 MCP 封装各自适用什么场景？

### 目标用户与使用场景（假设）

- **直接使用者**：在终端里运行 shell 命令的 AI 编程助手（如 Claude Code、Codex 类 agent），它们通过 `--help`、报错文本、退出码与 stdout 来“理解”工具，并且上下文窗口有限。
- **间接受益者**：维护 CLI 的开发者、编写 `SKILL.md` / `AGENTS.md` 的人、以及把 CLI 接入 CI/CD 的自动化脚本作者。
- **典型场景**：agent 在没有人工逐步确认的情况下，连续执行多次只读/写入命令，解析结果并决定下一步；失败时根据错误提示自我修正。

### 范围与边界

- 本文只研究**外部**公开资料与外部 CLI 做法，**不评价、不审计、不打分**本项目的 `kb` CLI。
- 覆盖：Anthropic 官方工程文章与 Claude Code 文档、5 个真实开发者 CLI 的官方文档、社区 CLI 规范（clig.dev）、agent 上下文/技能约定（AGENTS.md、llms.txt、SKILL.md）。
- 证据类型标注约定：
  - **【事实】**：可在所列 URL 上直接核对的原文或文档行为（访问日期均为 2026-12-18）。
  - **【推断】**：本文基于事实做的归纳、判断或设计建议，**不是**上述来源的原话。
  - **【待验证】**：公开来源未能确认、需要实测或向维护者确认的事项。
- 检索方式说明：本次优先抓取一手来源（官方文档页、官方手册页）。部分站点无法通过浏览器式抓取访问时，改用 `curl` 获取了同一公开页面；所有引用链接均已至少成功打开一次，个别页面（如 Stripe CLI 导航中的 “Agent setup”）在尝试时返回 404 或超时，**本文未引用未核实的页面**。

---

## 一、评估维度与评分 rubric

共 **10 个维度**，每个维度 0–3 分（0 缺失 / 1 基础 / 2 良好 / 3 优秀），总分 30 分。评分应**基于可观察行为**（运行 `--help`、实际调用、捕获 stdout/stderr/退出码），而不是仅凭 README 自述。

> 通用评分规则（【推断】）：
> - 一个维度取“**最高且全部满足**”的等级；只满足部分行为时取较低等级，并在取证表中写明缺口。
> - 某行为无法测试时记 `?`（证据不足），不默认按 0 分或满分处理。
> - 外部事实与评分者判断分开记录；评分表中每项都要附“证据命令 + 关键输出摘录 + 日期”。

### 维度总览

| # | 维度 | 核心问题 | 0 分 | 3 分 |
| --- | --- | --- | --- | --- |
| D1 | 可发现性与自描述 | agent 能否自己学会怎么用 | 无帮助/无示例 | 分层帮助 + 示例 + 机器/技能自描述 |
| D2 | 输出契约与可解析性 | 输出能否被稳定解析 | 只有人类输出 | 稳定 JSON/流契约 + 错误结构化 |
| D3 | 错误语义与退出码 | 失败能否被区分并自我修正 | 失败也退出 0/堆栈 | 文档化退出码 + 可操作错误 |
| D4 | 非交互与自动化 | 会不会卡在 TTY/stdin/浏览器 | 默认交互会卡死 | 自动非交互 + 显式覆盖 |
| D5 | 幂等与安全写入 | 写操作会不会误伤/重复 | 无保护 | dry-run + 确认 + 并发/幂等 |
| D6 | 上下文效率 | 会不会把上下文撑爆 | 全量/巨型输出 | 分页/字段/截断/详略/流式 |
| D7 | 认证与多环境 | 凭据与环境能否安全选择 | 只能交互登录 | 优先级明确 + 作用域 + 脱敏 |
| D8 | 组合与批处理 | 能否被管道/脚本批处理 | 只能逐条人跑 | stdin/stdout + 分页 + 任务级组合 |
| D9 | 可观测性与调试 | 出错能否定位 | 无诊断 | 结构化诊断 + 脱敏 + 日志控制 |
| D10 | 文档与 agent 集成 | 是否有 agent 可发现的知识入口 | 无文档入口 | 随版本分发的 skill/指引 + 评测 |

---

### D1 可发现性与自描述

**为什么 agent 需要**
agent 没有人类同事可以询问用法，它主要靠 `--help`、报错提示和仓库里的 agent 文档来发现能力边界。Anthropic 将“prompt-engineering tool descriptions”列为提升工具效果最有效的方法之一，并强调要把工具描述写到“像给新同事解释”那样明确；Claude Code 文档也指出，对没见过的 CLI，把它指向 `--help` 通常就够了。
- 【事实】Anthropic 原文：“When writing tool descriptions and specs, think of how you would describe your tool to a new hire on your team.” 以及 “pointing it at --help is enough.”
- 【事实】clig.dev 将“Discoverable”（完整帮助文本、示例、错误时提示下一步）列为 CLI 设计的首要目标之一。

**0–3 分行为化等级**

| 分数 | 等级 | 可观察行为 |
| --- | --- | --- |
| 0 | 缺失 | 没有 `-h/--help` 或帮助为空；没有任何示例；没有面向 agent 的说明入口。 |
| 1 | 基础 | 根命令与每个子命令都有 `--help`，列出参数和基本用法；但没有示例，不说明参数边界，错误时不提示正确用法，也没有 agent 文档。 |
| 2 | 良好 | 每层帮助包含参数说明、至少一个可直接复制的示例、相关环境变量；非法输入在 stderr 提示“错在哪 + 正确用法/可用选项”；仓库内有至少一种 LLM 友好入口（`AGENTS.md`、`llms.txt` 或 `SKILL.md`）。 |
| 3 | 优秀 | 在 2 的基础上：帮助明确说明“何时用/不用”及相似命令的边界；提供机器可读的自描述（schema/字段列表）或随版本分发的 agent 指引（如 CLI 内 `skill`/`agent` 命令、`--agent` 检测）；agent 无需读源码或完整 README 即可学会主要工作流。 |

**判断依据（取证点）**：根命令与若干子命令的 `--help` 文本是否含示例、环境变量、边界说明；非法参数/未知子命令时 stderr 是否给出修正建议；仓库与文档站是否存在 agent 可发现的入口。

**外部依据（访问日期 2026-12-18）**
- 【事实】Anthropic Engineering, *Writing effective tools for agents — with agents* (2025-09-11)：工具描述应显式化隐含上下文、避免歧义、参数命名明确。https://www.anthropic.com/engineering/writing-tools-for-agents
- 【事实】Claude Code Docs, *Best practices for Claude Code*：“If that system has a CLI, that's usually the easiest way in... For a CLI it hasn't seen before, pointing it at --help is enough.” https://code.claude.com/docs/en/best-practices （由 https://www.anthropic.com/engineering/claude-code-best-practices 跳转）
- 【事实】CLI Guidelines (clig.dev)：帮助、示例、错误时给出下一步建议。https://clig.dev/
- 【事实】AGENTS.md 将自身定位为 “a README for agents”。https://agents.md/
- 【事实】Supabase CLI 提供 `supabase skill display` 输出 agent 指引；Vercel CLI 提供 `vercel agent init` 生成 `AGENTS.md`；Railway CLI 提供 `railway skills install`。https://supabase.com/docs/reference/cli/introduction ； https://vercel.com/docs/cli ； https://docs.railway.com/reference/cli-api

---

### D2 输出契约与可解析性

**为什么 agent 需要**
agent 需要把命令输出喂给后续逻辑或工具调用。面向人的彩色表格、进度条、混合日志一旦进入 stdout，就会破坏 JSON 解析；字段命名晦涩或结构不稳定会让 agent 误读。Anthropic 建议返回有语义的字段，并可通过 `response_format` 在简洁/详细间切换；clig.dev 要求“机器可读内容走 stdout，日志和错误走 stderr”，并支持 `--json`。
- 【事实】clig.dev：“Anything that is machine readable should also go to stdout” “Send messaging to stderr” “Display output as formatted JSON if `--json` is passed.”
- 【事实】Anthropic 建议用 `response_format` 枚举控制简洁/详细响应（示例中“concise”响应约为“detailed”的 1/3 token），并优先返回 `name`、`file_type` 等有语义字段而非裸 UUID。

**0–3 分行为化等级**

| 分数 | 等级 | 可观察行为 |
| --- | --- | --- |
| 0 | 缺失 | 只有面向人的文本/表格/彩色输出，无 `--json`；stdout 混入进度或日志；输出随终端宽度变化。 |
| 1 | 基础 | 有 `--json` 等机器开关，成功时可被标准 JSON 解析；但错误仍以人类文本输出，stdout/stderr 分离不严格，非 TTY 仍带 ANSI 颜色，字段未文档化。 |
| 2 | 良好 | 机器模式下 stdout 只含结构化文档、stderr 只含诊断；错误也结构化（含 code/message 等）；非 TTY 或 `NO_COLOR` 时自动去色/去动画；字段命名稳定并在文档列出；支持至少一种裁剪手段（`--fields`/字段列表、`--limit`、`--jq`）。 |
| 3 | 优秀 | 在 2 的基础上：有明确的契约/兼容性说明；大结果集支持分页游标或 NDJSON 流；提供简洁/详细两档输出或等效筛选；截断时有显式字段（如 `truncated`/`nextCursor`）与继续获取方式；输出不依赖 TTY。 |

**判断依据（取证点）**：同一命令分别以人类模式与 `--json` 运行，检查 stdout 是否可被 `JSON.parse`、stderr 是否为空、非 TTY 是否带 ANSI；错误场景下 stdout/stderr 结构与退出码；字段文档是否存在；列表默认大小与裁剪参数。

**外部依据（访问日期 2026-12-18）**
- 【事实】CLI Guidelines：stdout/stderr 分工、`--json`、`NO_COLOR`、非 TTY 不显示动画。https://clig.dev/
- 【事实】Anthropic Engineering, *Writing effective tools for agents*：response_format（concise/detailed）、语义化字段名、结构化响应需按评测选择。https://www.anthropic.com/engineering/writing-tools-for-agents
- 【事实】GitHub CLI 手册：`gh pr list --json <fields>`、`--jq <expression>`、`--template <string>` 及 JSON Fields 列表。https://cli.github.com/manual/gh_pr_list
- 【事实】Supabase CLI 全局 `--output-format <text|json|stream-json>`（stream-json 为 NDJSON）；文档声明 “JSON, stream-json, -o and non-interactive runs” 不会交互提示。https://supabase.com/docs/reference/cli/introduction
- 【事实】Vercel CLI 全局选项定义了明确的退出码语义与 `--no-color`/`NO_COLOR=1`。https://vercel.com/docs/cli/global-options

---

### D3 错误语义与退出码

**为什么 agent 需要**
agent 的自我修正依赖“失败是否被正确表达”和“错误是否告诉我下一步改什么”。如果所有失败都返回 0，脚本与 agent 会误判成功；如果错误只有不透明代码或堆栈，agent 无法定位是参数、认证还是远端状态问题。Anthropic 明确建议把错误响应写成“具体且可操作的改进建议，而不是不透明错误码或堆栈”；clig.dev 要求非零退出码映射到主要失败模式。
- 【事实】Anthropic 原文：“you can prompt-engineer your error responses to clearly communicate specific and actionable improvements, rather than opaque error codes or tracebacks.”
- 【事实】clig.dev：“Return zero exit code on success, non-zero on failure.” “Map the non-zero exit codes to the most important failure modes.”

**0–3 分行为化等级**

| 分数 | 等级 | 可观察行为 |
| --- | --- | --- |
| 0 | 缺失 | 失败时退出码仍为 0，或直接抛出堆栈/崩溃；错误信息无法说明发生了什么。 |
| 1 | 基础 | 成功 0、失败非 0，但所有失败基本都用同一个退出码（如恒为 1）；错误文本是自然语言但无修正建议。 |
| 2 | 良好 | 退出码可区分至少三类失败（如用法/参数、认证/权限、远端/运行时）；错误消息指出具体出错字段或资源及修正方式；不把堆栈、令牌等内部细节直接抛给调用方；并发冲突与网络/服务端错误可区分。 |
| 3 | 优秀 | 在 2 的基础上：退出码与错误码在文档中列表化且机器模式输出结构化 error（code、message、可选 hint/field、HTTP 状态等）；错误主动给出可直接执行的下一步命令/参数；明确区分可重试与不可重试错误（且不对非幂等写自动重放）。 |

**判断依据（取证点）**：构造缺参数、未知子命令、未认证、权限不足、资源不存在、并发冲突、网络不可达等场景，记录退出码、stdout/stderr 文本与是否泄露内部细节；查文档是否有退出码表。

**外部依据（访问日期 2026-12-18）**
- 【事实】CLI Guidelines：退出码映射主要失败模式；错误要“rewrite for humans”，提前失败并让错误可理解。https://clig.dev/
- 【事实】Anthropic Engineering, *Writing effective tools for agents*：错误响应应具体可操作，而非不透明代码或 traceback。https://www.anthropic.com/engineering/writing-tools-for-agents
- 【事实】GitHub CLI 手册定义：成功 0、失败 1、取消 2、需要认证 4，并提醒部分命令可能有额外退出码。https://cli.github.com/manual/gh_help_exit-codes
- 【事实】Vercel CLI 全局选项定义：0 成功或帮助；1 运行失败（API/构建失败）；2 用法错误（未知选项、缺参数、非法值）；不存在的命令路径帮助退出 2。https://vercel.com/docs/cli/global-options

---

### D4 非交互与自动化

**为什么 agent 需要**
agent 运行在非交互子进程中：没有 TTY、没人按回车、也不该弹出浏览器。任何等待 stdin 或打开浏览器的命令都会让 agent 卡住或超时。clig.dev 要求只在 stdin 是交互 TTY 时才提示，并提供 `--no-input`；主流 CLI 把 `--yes`/`--non-interactive` 作为自动化必备开关。
- 【事实】clig.dev：“Only use prompts or interactive elements if stdin is an interactive terminal (a TTY).” “If `--no-input` is passed, don't prompt or do anything interactive.”
- 【事实】Vercel CLI 文档：`--non-interactive` 用于 CI/CD、脚本和 agent 环境；“When the CLI detects that it is running under an agent, non-interactive mode is the default.”
- 【事实】Supabase CLI：`--yes` 应答所有提示；JSON/stream-json 与非交互运行不会提示，需要 `--yes`；从 stdin 管道传入的回答会被忽略。Railway CLI 提供 `login --browserless` 与全局 `-y/--yes`。

**0–3 分行为化等级**

| 分数 | 等级 | 可观察行为 |
| --- | --- | --- |
| 0 | 缺失 | 默认进入交互问答、等待 stdin 或打开浏览器；非 TTY 下挂起或失败且无提示。 |
| 1 | 基础 | 提供某种非交互途径（环境变量或开关），但需读源码才知道；仍有个别命令/错误路径会提示或开浏览器。 |
| 2 | 良好 | 所有可能写或危险的操作都有显式非交互确认开关（`--yes`/`--force`/`--no-input`/`--non-interactive`）；检测到非 TTY 或机器输出模式时不等待 stdin，缺开关时快速失败并说明需要加什么；登录有无浏览器/token 路径；分页器可禁用。 |
| 3 | 优秀 | 在 2 的基础上：能检测 agent/CI 环境并默认非交互（同时允许显式覆盖）；危险确认默认安全选项（默认 No）；对无 TTY 的各条失败路径给出统一、可操作的提示；文档明确列出 CI/agent 用法。 |

**判断依据（取证点）**：在无 TTY 环境（管道、CI、关闭 stdin）运行所有主要读写命令，观察是否挂起/超时/弹浏览器；检查是否有 `--yes`、`--no-input`、`--non-interactive`、`--browserless`、`GH_PROMPT_DISABLED` 等机制；检查分页器行为。

**外部依据（访问日期 2026-12-18）**
- 【事实】CLI Guidelines：TTY 检测、`--no-input`、仅在交互终端使用分页器、危险操作确认约定。https://clig.dev/
- 【事实】Vercel Docs, *CLI Global Options*：`--non-interactive`，以及 agent 环境下默认非交互。https://vercel.com/docs/cli/global-options
- 【事实】Supabase Docs, *CLI Reference*：`--agent <auto|yes|no>`、`--yes`、`SUPABASE_YES`，以及“piped answers are never read”。https://supabase.com/docs/reference/cli/introduction
- 【事实】Railway Docs, *CLI*：`railway login --browserless`；Global options `-y, --yes`。https://docs.railway.com/reference/cli-api ； https://docs.railway.com/cli/global-options
- 【事实】GitHub CLI 环境变量：`GH_PROMPT_DISABLED` 禁用终端内交互提示；`GH_PAGER`/`PAGER` 控制分页器；`GH_FORCE_TTY` 强制终端风格输出。https://cli.github.com/manual/gh_help_environment

---

### D5 幂等与安全写入

**为什么 agent 需要**
agent 会重试、会一次连续执行多步写操作，而且出错时没有人眼在旁拦截。没有 dry-run/确认/并发控制，agent 容易重复创建、覆盖他人修改或半途留下不一致状态。clig.dev 要求“危险操作前确认”、支持 `--dry-run`、`--force`，并尽量幂等；Anthropic 也提示 MCP 工具注解应披露哪些工具会做破坏性变更。
- 【事实】clig.dev：“Confirm before doing anything dangerous.” “Doing a dry-run of a complex operation before running it for real.” “operations should be idempotent where possible”
- 【事实】Supabase `supabase pull` 的 `--dry-run` 打印与真实执行相同的披露正文而不写入；托管变更确认默认 No；拒绝时以非零退出且不写入；写前检查 git 脏状态，非交互/机器输出场景下默认中止除非 `--force`。
- 【事实】Wrangler `wrangler deploy --dry-run` 只编译不部署；`--strict` 在非交互环境中阻止可能覆盖远端设置的部署。

**0–3 分行为化等级**

| 分数 | 等级 | 可观察行为 |
| --- | --- | --- |
| 0 | 缺失 | 写/破坏性操作无确认、无 dry-run、无并发保护；失败或超时后自动重放写操作；重复执行产生重复资源。 |
| 1 | 基础 | 危险操作有交互确认，或有 `--force`/`--dry-run` 之一；但 dry-run 只给占位提示，对非交互写入没有明确保护。 |
| 2 | 良好 | 写操作提供 dry-run/plan 并能预览具体将发生的变更；非交互写入需显式确认/`--yes`；并用 revision/版本号/条件更新检测并发冲突且不自动重试；失败时状态明确（不静默部分写入）。 |
| 3 | 优秀 | 在 2 的基础上：写操作支持幂等键或 upsert/幂等语义，重复执行结果可验证一致；dry-run 的披露结构与真实执行一致；能主动检测“脏工作区/远端漂移”等风险并默认拒绝（除非强制）；明确区分可重试读与不可重试写。 |

**判断依据（取证点）**：对创建/更新/删除类命令检查 dry-run/plan 输出是否与真实披露一致；重复执行同一写命令的结果；并发更新时是否用版本号检测冲突；失败/超时后是否自动重试；是否提供 `--force`/`--yes` 及默认确认值。

**外部依据（访问日期 2026-12-18）**
- 【事实】CLI Guidelines：危险操作确认、`--dry-run`、`--force`、幂等。https://clig.dev/
- 【事实】Supabase Docs, *CLI Reference*（`supabase pull` 等命令）：dry-run 打印真实披露正文、托管变更确认默认 No、脏 git 检查、`--yes`/`SUPABASE_YES`。https://supabase.com/docs/reference/cli/introduction
- 【事实】Cloudflare Docs, *Wrangler commands*：`deploy --dry-run`、`--strict`（非交互环境防覆盖）、`wrangler init --yes`。https://developers.cloudflare.com/workers/wrangler/commands/workers/
- 【事实】Anthropic Engineering, *Writing effective tools for agents*：工具注解（annotations）应披露 open-world 访问或破坏性变更；评测应统计 tool errors。https://www.anthropic.com/engineering/writing-tools-for-agents
- 【事实】Railway Docs, *CLI*：`railway config plan`（预览配置变更）、`railway down --yes`。https://docs.railway.com/reference/cli-api

---

### D6 上下文效率

**为什么 agent 需要**
上下文是 agent 最稀缺的资源。列表命令一次吐出整页 HTML、上千行记录或冗长字段，会挤占推理空间、增加成本并诱发错误。Anthropic 指出 Claude Code 默认把工具响应限制在 25,000 token，并建议用分页、范围选择、过滤、截断和合理默认值控制体积；`llms.txt` 也强调“文件本身小到能进上下文，细节放在链接后面”。
- 【事实】Anthropic 原文：“For Claude Code, we restrict tool responses to 25,000 tokens by default.” 建议实现 “pagination, range selection, filtering, and/or truncation with sensible default parameter values”。
- 【事实】`llms.txt`（v2.1）：HTML 页面夹杂导航、广告、JavaScript，转回干净文本困难且浪费 token；“The file itself stays small enough to fit in context. The detail lives behind the links, and is fetched only when needed.”

**0–3 分行为化等级**

| 分数 | 等级 | 可观察行为 |
| --- | --- | --- |
| 0 | 缺失 | 默认返回全量数据/整页 HTML/巨大对象；无分页、无上限、无摘要；字段重复或充斥无意义 ID。 |
| 1 | 基础 | 有 `--limit` 或分页之一，但默认值过大；无字段选择/过滤；列表接口默认带正文全文。 |
| 2 | 良好 | 列表默认精简且页大小合理；支持 `--limit`/游标/`--fields`/`--jq` 之一；有截断或总数提示；列表与详情分离（列表不含全文，按需取正文）；正文提供 Markdown/纯文本可读形式或可转换为干净文本。 |
| 3 | 优秀 | 在 2 的基础上：提供简洁/详细两档响应或等效详略控制；截断时明确告知并给出继续获取方式（游标/页码/过滤建议）；支持 NDJSON 流式边读边处理；对超大内容有默认上限并提示改用文件/分页。 |

**判断依据（取证点）**：测量默认列表与详情命令的输出字节/行数/token 估算；检查默认 `limit`、是否有字段选择、列表是否带全文；对超长内容检查截断标志与后续获取提示；检查是否支持流式输出。

**外部依据（访问日期 2026-12-18）**
- 【事实】Anthropic Engineering, *Writing effective tools for agents*：token 效率、25,000 token 默认上限、分页/过滤/截断、简洁 vs 详细响应（~72 vs ~206 tokens 示例）。https://www.anthropic.com/engineering/writing-tools-for-agents
- 【事实】Anthropic Engineering, *Code execution with MCP* (2025-11-04)：大量工具定义与中间结果会消耗上下文，渐进披露与在代码中过滤可显著降低 token（文中示例 150,000 → 2,000 tokens）。https://www.anthropic.com/engineering/code-execution-with-mcp
- 【事实】llms.txt 规范：HTML 对 agent 不友好、上下文有限；“detail lives behind the links”。https://llmstxt.org/
- 【事实】GitHub CLI：`gh pr list --limit` 默认 30，支持 `--json <fields>` 与 `--jq`；`gh api --paginate` 与 `--slurp`。https://cli.github.com/manual/gh_pr_list ； https://cli.github.com/manual/gh_api

---

### D7 认证与多环境

**为什么 agent 需要**
agent 常在 CI、沙箱或多项目环境里运行，无法做交互式登录；令牌若只支持命令行参数，会出现在进程列表和日志中。此外，同一 CLI 往往要连多个服务端/组织/项目/环境，选择机制不清晰会导致“改错环境”。clig.dev 建议密钥只通过凭据文件、管道等 IPC 方式传入；Vercel 文档明确推荐用 `VERCEL_TOKEN` 环境变量而非 `--token`，因为参数可能暴露在进程列表和日志中。
- 【事实】Vercel: “Using the VERCEL_TOKEN environment variable is recommended for CI/CD pipelines because it avoids exposing the token in command-line arguments, which can be visible in process lists and logs.”（若两者都给，`--token` 优先）
- 【事实】Wrangler 支持 `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`，日志默认脱敏（`WRANGLER_LOG_SANITIZE` 默认 `true`）。
- 【事实】Railway 区分 `RAILWAY_TOKEN`（项目级）与 `RAILWAY_API_TOKEN`（账户/工作区级）。

**0–3 分行为化等级**

| 分数 | 等级 | 可观察行为 |
| --- | --- | --- |
| 0 | 缺失 | 只能交互登录；凭据只能写死在参数或明文文件；无法选择目标服务端/项目/环境。 |
| 1 | 基础 | 支持环境变量传令牌；有基本配置文件或 profile；但多环境目标选择不明确，或凭据文件权限不受控。 |
| 2 | 良好 | 配置优先级清晰（flag > env > 配置文件）且临时覆盖不回写；多环境/多目标可用显式 flag/env 选择（如 `--server`/`--profile`/`--env`/`--project`）；凭据文件权限收紧；正常输出与错误不打印令牌；登出行为明确（本地清理 vs 远端撤销）。 |
| 3 | 优秀 | 在 2 的基础上：支持作用域最小权限令牌/多账号切换；诊断输出与日志默认脱敏；提供不泄密的身份/认证状态查询；文档明确推荐 CI/agent 的传参方式并说明 `--token` 的暴露风险；凭据来源优先级可核对。 |

**判断依据（取证点）**：在多个目标（测试服务端/项目/环境）间切换，检查选择参数与优先级；同时存在 flag/env/文件时行为；配置文件权限；出错和调试输出是否出现 token；登录/登出后的服务端状态说明。

**外部依据（访问日期 2026-12-18）**
- 【事实】CLI Guidelines：密钥应通过凭据文件、管道等机制而非参数传入；环境变量用于行为覆盖。https://clig.dev/
- 【事实】Vercel Docs, *CLI Global Options*：`--token`/`VERCEL_TOKEN` 优先级与推荐；`--scope`、`--project`、`VERCEL_PROJECT_ID`/`VERCEL_ORG_ID`；`--cwd`；`--no-color`。https://vercel.com/docs/cli/global-options
- 【事实】GitHub CLI 环境变量：`GH_TOKEN`/`GITHUB_TOKEN`、`GH_ENTERPRISE_TOKEN`、`GH_HOST`、`GH_CONFIG_DIR`、`NO_COLOR`、`GH_DEBUG`。https://cli.github.com/manual/gh_help_environment
- 【事实】Cloudflare Docs, *Wrangler system environment variables*：`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`、`WRANGLER_LOG_SANITIZE`（默认 true）、ND-JSON 输出文件变量。https://developers.cloudflare.com/workers/wrangler/system-environment-variables/
- 【事实】Supabase Docs, *CLI Reference*：`SUPABASE_ACCESS_TOKEN` 可跳过登录；`login` 优先存入系统 keyring，不可用时写明文文件并给出路径；`--profile`、`--workdir`。https://supabase.com/docs/reference/cli/introduction
- 【事实】Railway Docs, *CLI*：`RAILWAY_TOKEN` 与 `RAILWAY_API_TOKEN` 的作用域差异。https://docs.railway.com/reference/cli-api

---

### D8 组合与批处理

**为什么 agent 需要**
agent 擅长把命令当积木：从 stdin 喂输入、把 stdout 接给下一个工具、一次分页取完或对多个目标批量操作。Anthropic 建议工具应支持组合与高频多步工作流，而不是让 agent 为每个底层 API 端点单独绕一圈。clig.dev 强调标准输入输出是程序组合的基础，文件参数应支持 `-` 表示 stdin/stdout。
- 【事实】Anthropic：“Tools can consolidate functionality, handling potentially multiple discrete operations (or API calls) under the hood.” 举例用 `search_logs` 替代 `read_logs`、用 `schedule_event` 组合多步。
- 【事实】GitHub CLI `gh api --input <file>` 支持 `-` 从 stdin 读取请求体；`--paginate` 依次请求所有分页，`--slurp` 合并为外层数组。

**0–3 分行为化等级**

| 分数 | 等级 | 可观察行为 |
| --- | --- | --- |
| 0 | 缺失 | 只能人工单条执行；不能从 stdin 读输入或向 stdout 写数据；强依赖当前 cwd/交互状态且不可覆盖。 |
| 1 | 基础 | 有正常的 stdout 与退出码，可被外部脚本逐条循环调用；但没有 stdin/`-` 约定，也没有批量/分页拉取。 |
| 2 | 良好 | 支持 `-` 或 `--input <file>` 读入；支持分页/批量拉取（`--paginate`、多 ID/多目标）之一；可用 flag 显式指定 cwd/配置/目标环境；输出可接 `jq`（`--json` 加可选 `--jq`）。 |
| 3 | 优秀 | 在 2 的基础上：提供高层任务级组合命令减少往返轮次；批量操作有逐项状态或 NDJSON 流式部分失败报告，便于 agent 核验与续跑；各子命令的输入输出格式一致、可互相管道。 |

**判断依据（取证点）**：尝试 `echo ... | cmd ... -` 或 `--input -`；检查分页/批量参数；检查 `--cwd`/`--config`/环境参数；检查 JSON 输出能否直接接 `jq`；检查多步任务是否可在一个命令内完成。

**外部依据（访问日期 2026-12-18）**
- 【事实】CLI Guidelines：标准 in/out/err 与管道组合；文件输入输出支持 `-`；JSON 与 curl/jq 组合。https://clig.dev/
- 【事实】Anthropic Engineering, *Writing effective tools for agents*：工具合并/任务级工作流（`search_logs`、`schedule_event`），而非机械包装 API 端点。https://www.anthropic.com/engineering/writing-tools-for-agents
- 【事实】GitHub CLI 手册 `gh api`：`--input <file>`（`-` 读 stdin）、`--paginate`、`--slurp`、`--jq`、`--template`、`--cache`。https://cli.github.com/manual/gh_api
- 【事实】Supabase Docs, *CLI Reference*：`--output-format json|stream-json`（NDJSON）；`supabase pull` 一步完成 config/migration/db/functions 四步并输出逐步骤 JSON 状态。https://supabase.com/docs/reference/cli/introduction
- 【事实】Railway Docs, *CLI*：`railway run`、`railway api '<GraphQL>'`、`railway up --detach`。https://docs.railway.com/reference/cli-api

---

### D9 可观测性与调试

**为什么 agent 需要**
agent 需要知道“是哪一步、哪个请求、因为什么失败”，才能重试或换个策略。Anthropic 的评测建议不仅看正确率，还要收集单次工具调用耗时、工具调用次数、token 消耗和工具错误；clig.dev 强调错误时把日志打出来而不是藏在进度条后，且不要打印吓人的堆栈。
- 【事实】Anthropic 评测指标：“the total runtime of individual tool calls and tasks, the total number of tool calls, the total token consumption, and tool errors.”
- 【事实】Wrangler 支持 `WRANGLER_LOG`（none/error/warn/info/log/debug）、`WRANGLER_LOG_PATH`、`WRANGLER_LOG_SANITIZE`；`WRANGLER_OUTPUT_FILE_PATH` 写入 ND-JSON 事件文件供 CI/自动化读取。
- 【事实】Supabase `--debug` 输出 debug 日志到 stderr；GitHub CLI `GH_DEBUG` 将详细输出写到 stderr；Vercel `--debug/-d` 提供更详细的输出。

**0–3 分行为化等级**

| 分数 | 等级 | 可观察行为 |
| --- | --- | --- |
| 0 | 缺失 | 失败时没有可定位信息或只有堆栈；无 `--verbose`/`--debug`；无请求 ID、状态码或耗时。 |
| 1 | 基础 | 有 `--debug`/`--verbose` 等开关，能多打一些日志；错误有简短消息。 |
| 2 | 良好 | 调试日志固定走 stderr，不污染机器 stdout；包含请求 ID/HTTP 状态/耗时等定位字段；日志默认脱敏；有日志文件或级别控制。 |
| 3 | 优秀 | 在 2 的基础上：提供机器可读的诊断/事件流（如结构化日志或 NDJSON）并能区分阶段；错误附带可复现上下文（方法/路径/请求 ID，不含密钥）；支持静默到 debug 的完整日志级别控制。 |

**判断依据（取证点）**：在 `--json` 下叠加 `--debug`，确认 stdout 仍可解析；检查日志字段（请求 ID、状态码、耗时）；触发错误查看日志是否落盘/脱敏；是否可调日志级别与静默。

**外部依据（访问日期 2026-12-18）**
- 【事实】Anthropic Engineering, *Writing effective tools for agents*：评测需收集运行时长、调用次数、token 消耗与工具错误。https://www.anthropic.com/engineering/writing-tools-for-agents
- 【事实】CLI Guidelines：错误时输出日志、不要直接抛堆栈、提供 `--verbose`/`--debug` 类开关。https://clig.dev/
- 【事实】Cloudflare Docs, *Wrangler system environment variables*：`WRANGLER_LOG`、`WRANGLER_LOG_PATH`、`WRANGLER_LOG_SANITIZE`（默认 true）、`WRANGLER_OUTPUT_FILE_PATH`（ND-JSON，供自动化读取）。https://developers.cloudflare.com/workers/wrangler/system-environment-variables/
- 【事实】GitHub CLI 环境变量：`GH_DEBUG` 将 verbose 输出写到 stderr（设为 `api` 可记录 HTTP 调试）。https://cli.github.com/manual/gh_help_environment
- 【事实】Supabase Docs, *CLI Reference*：`--debug` 输出 debug 日志到 stderr。https://supabase.com/docs/reference/cli/introduction

---

### D10 文档与 agent 集成

**为什么 agent 需要**
即使 CLI 本身设计良好，agent 也需要知道“什么时候用它、标准流程是什么、哪些坑不能踩”。`AGENTS.md`、`llms.txt`、`SKILL.md` 分别提供了仓库级指令、文档索引和按需加载的技能说明；渐进披露让 agent 平时只加载名称和描述，需要时再读全文。Anthropic 还建议用真实任务评测并回看 transcript 来迭代工具与描述。
- 【事实】Agent Skills：一个 skill 是包含 `SKILL.md` 的目录，文件以 YAML frontmatter 的 `name` 和 `description` 开头；启动时只预加载名称和描述（第一层渐进披露），正文在相关时加载（第二层），附加文件按需读取（第三层）。
- 【事实】Claude Code 文档：有 CLI 的系统通常最容易接入；没有 CLI 的系统才用 MCP；已连接的 MCP 服务器即使没用到也会把工具名和说明加进上下文。
- 【事实】Supabase CLI 文档站首句提示 “For AI agents: the documentation index is at llms.txt. Guide pages have a markdown version at the same path with .md appended”；CLI 内置 `supabase skill display` 打印 agent 指引。Vercel `vercel agent init` 生成 `AGENTS.md`；Railway `railway setup agent` 配置 skills/MCP/认证。

**0–3 分行为化等级**

| 分数 | 等级 | 可观察行为 |
| --- | --- | --- |
| 0 | 缺失 | 除零散帮助外没有可用文档；没有 agent 可发现的入口；帮助与文档相互矛盾。 |
| 1 | 基础 | README 有基本命令示例和认证说明；但只有面向人的长文或 HTML，没有 `AGENTS.md`/`llms.txt`/`SKILL.md` 等 LLM 友好入口。 |
| 2 | 良好 | 至少提供一种机器可发现的入口（`AGENTS.md`、`llms.txt` 或 `SKILL.md`），包含常用工作流、参数与注意事项；文档有 Markdown 版本或单文件全文；CLI 帮助与文档一致。 |
| 3 | 优秀 | 在 2 的基础上：CLI 自带随安装版本分发的 agent 指引/skill 命令；明确何时用 CLI、何时用 MCP 或其他接口；提供基于真实任务的评测或示例 transcript 并据此迭代；文档入口包含清晰的“先读这里”索引，控制上下文体积。 |

**判断依据（取证点）**：仓库/文档站是否有 `AGENTS.md`、`llms.txt`、`SKILL.md` 或等效入口；CLI 是否有 `skill`/`agent` 类子命令；文档是否随版本更新；是否说明与 MCP 的分工；是否提供评测样例。

**外部依据（访问日期 2026-12-18）**
- 【事实】AGENTS.md：面向编码 agent 的开放格式，“a README for agents”。https://agents.md/
- 【事实】llms.txt（v2.1）：为 agent 提供站点级 Markdown 索引与 `.md` 版本页面。https://llmstxt.org/
- 【事实】Anthropic Engineering, *Equipping agents for the real world with Agent Skills* (2025-10-16)：`SKILL.md` 结构、渐进披露、可附带可执行脚本、技能可补充 MCP 服务器。https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills
- 【事实】Claude Code Docs, *Best practices*：有 CLI 时优先 CLI，`--help` 足够；无 CLI 时用 MCP；不需要的 MCP 服务器会增加上下文，建议关闭。https://code.claude.com/docs/en/best-practices
- 【事实】Supabase Docs, *CLI Reference*（`supabase skill display`、文档站 llms.txt/.md 提示）。https://supabase.com/docs/reference/cli/introduction ； https://supabase.com/docs/reference/cli/supabase-skill
- 【事实】Vercel Docs, *CLI*：`vercel agent init` 生成带 Vercel 部署最佳实践的 `AGENTS.md`。https://vercel.com/docs/cli
- 【事实】Railway Docs, *Agents* 与 *CLI*：`railway setup agent`、`railway skills install`、`railway mcp install`。https://docs.railway.com/agents ； https://docs.railway.com/reference/cli-api

---

## 二、各维度的 agent 相关性与外部依据汇总

> 本节给出“为什么 agent 需要”的速查表；每个维度已在第一部分给出 0–3 分等级与完整出处。

| 维度 | 对 agent 的核心价值（【推断】） | 至少一个外部依据（访问日期 2026-12-18） |
| --- | --- | --- |
| D1 可发现性与自描述 | 让 agent 无需人教即可学会调用方式与边界 | Anthropic, *Writing effective tools for agents*： https://www.anthropic.com/engineering/writing-tools-for-agents ； clig.dev： https://clig.dev/ |
| D2 输出契约与可解析性 | 输出能被程序稳定解析，减少幻觉与解析失败 | clig.dev： https://clig.dev/ ； gh 手册： https://cli.github.com/manual/gh_pr_list |
| D3 错误语义与退出码 | 失败可判断、可自愈，避免把失败当成功 | gh 退出码： https://cli.github.com/manual/gh_help_exit-codes ； Vercel： https://vercel.com/docs/cli/global-options |
| D4 非交互与自动化 | 不会在无人值守时卡死或弹交互 | Vercel： https://vercel.com/docs/cli/global-options ； Supabase： https://supabase.com/docs/reference/cli/introduction |
| D5 幂等与安全写入 | 防止重复副作用、误覆盖与半成品状态 | clig.dev： https://clig.dev/ ； Supabase： https://supabase.com/docs/reference/cli/introduction ； Wrangler： https://developers.cloudflare.com/workers/wrangler/commands/workers/ |
| D6 上下文效率 | 少占上下文、少花 token、减少无关信息干扰 | Anthropic： https://www.anthropic.com/engineering/writing-tools-for-agents ； llms.txt： https://llmstxt.org/ |
| D7 认证与多环境 | 无人值守也能安全认证并选对目标环境 | Vercel： https://vercel.com/docs/cli/global-options ； Wrangler 环境变量： https://developers.cloudflare.com/workers/wrangler/system-environment-variables/ |
| D8 组合与批处理 | 可用管道、批量和任务级命令减少往返 | gh api： https://cli.github.com/manual/gh_api ； Anthropic： https://www.anthropic.com/engineering/writing-tools-for-agents |
| D9 可观测性与调试 | 出错时能定位阶段与原因，支持自我修正 | Wrangler 环境变量： https://developers.cloudflare.com/workers/wrangler/system-environment-variables/ ； Anthropic： https://www.anthropic.com/engineering/writing-tools-for-agents |
| D10 文档与 agent 集成 | 提供 agent 可发现、按需加载的流程知识 | AGENTS.md： https://agents.md/ ； llms.txt： https://llmstxt.org/ ； Agent Skills： https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills |

> 说明（【推断】）：以上“对 agent 的核心价值”列是本文的归纳，并非来源原文；右侧“外部依据”列是可直接打开核对的事实来源。

---

## 三、优秀案例特征：5 个真实 CLI 的具体做法与出处

> 以下均为 **【事实】**：来自 2026-12-18 抓取到的官方文档；具体参数与行为以对应官方页面为准，产品版本更新后可能变化。

### 3.1 GitHub CLI（`gh`）

- **结构化输出与字段筛选**：`gh pr list` 支持 `--json <fields>`（输出指定字段的 JSON）、`--jq <expression>`（jq 过滤）、`--template <string>`（Go 模板），并在手册中列出可用 JSON 字段；`--limit` 默认 30。出处：https://cli.github.com/manual/gh_pr_list
- **API 透传与分页**：`gh api` 支持 `--paginate`（自动请求所有分页）、`--slurp`（把各页合并为外层数组）、`--jq`、`--template`、`--input <file>`（`-` 从 stdin 读请求体）、`--cache <duration>`、`--silent`。出处：https://cli.github.com/manual/gh_api
- **退出码约定**：成功 0、失败 1、取消 2、需要认证 4，并提示某些命令可能有额外退出码。出处：https://cli.github.com/manual/gh_help_exit-codes
- **环境变量适配自动化**：`GH_TOKEN`/`GITHUB_TOKEN` 认证、`GH_HOST` 指定实例、`GH_CONFIG_DIR` 指定配置目录、`GH_PROMPT_DISABLED` 禁用交互提示、`GH_PAGER`/`PAGER` 控制分页器、`NO_COLOR`/`CLICOLOR` 控制颜色、`GH_FORCE_TTY` 强制终端样式输出、`GH_DEBUG` 以 verbose 写到 stderr。出处：https://cli.github.com/manual/gh_help_environment

### 3.2 Cloudflare Wrangler

- **无副作用预览**：`wrangler deploy --dry-run` 只编译不部署到线上服务器；可与 `--outdir` 配合。出处：https://developers.cloudflare.com/workers/wrangler/commands/workers/
- **非交互保护与确认**：`wrangler init --yes` 回答所有提示；`wrangler deploy --strict` 在非交互环境中阻止可能覆盖远端设置的部署；`wrangler dev --show-interactive-dev-session` 默认仅在终端支持交互时显示交互会话；支持 `--log-level` 与 `--cwd`。出处：https://developers.cloudflare.com/workers/wrangler/commands/workers/
- **无认证的 agent 部署通道**：`wrangler deploy --temporary` 面向 AI agent 或尚未完成 Cloudflare 认证的环境，创建/复用临时预览账户并打印认领 URL。出处：https://developers.cloudflare.com/workers/wrangler/commands/workers/
- **认证、日志与机读事件**：环境变量提供 `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`（供 CI/CD 与自动化）；`WRANGLER_LOG`（none/error/warn/info/log/debug）、`WRANGLER_LOG_PATH`、`WRANGLER_LOG_SANITIZE`（默认 true，脱敏日志）；`WRANGLER_OUTPUT_FILE_PATH` 将部署/版本/错误等以 ND-JSON 写入文件，“useful for CI/CD pipelines and automation tools that need to programmatically access deployment information”；`FORCE_COLOR=0` 去色。出处：https://developers.cloudflare.com/workers/wrangler/system-environment-variables/

### 3.3 Supabase CLI

- **面向 agent 的全局开关**：`--agent <auto|yes|no>` 覆盖 agent 检测；`--output-format <text|json|stream-json>`（stream-json 为 NDJSON）；`--debug` 输出调试日志到 stderr；`--profile` 选择连接配置；`--workdir` 显式指定目录；`--yes` 回答所有提示；`-h/--help`。出处：https://supabase.com/docs/reference/cli/introduction
- **内置 agent 技能文档**：`supabase skill display [topic]` 打印当前安装版本的 agent 指引（Markdown；配合 `--output-format json|stream-json` 时在 `markdown` 字段返回）。出处：https://supabase.com/docs/reference/cli/introduction ； https://supabase.com/docs/reference/cli/supabase-skill
- **dry-run 与机器可读的写入披露**：`supabase pull` 的 `--dry-run` 打印与真实执行相同的完整披露正文后退出且不写入；托管变更确认默认 No，拒绝时非零退出；`--output-format json|stream-json` 与非交互运行不能提示，因此必须显式 `--yes`（或 shell 中导出的 `SUPABASE_YES`，放在 `supabase/.env` 里不算），管道输入被忽略；写前检查 git 未提交改动，非交互/机器输场景默认中止除非 `--force`；JSON 输出为单个对象（含 `schema_version`、`dry_run`、`confirmed`、`wrote`、`steps` 等），每步带状态（changed/unchanged/skipped/planned/failed）。出处：https://supabase.com/docs/reference/cli/introduction
- **认证与 CI 路径**：`SUPABASE_ACCESS_TOKEN` 可跳过登录；`supabase login` 优先存系统 keyring，不可用时写入明文 token 文件并说明路径；`--no-browser` 与 `--token` 支持无浏览器登录。出处：https://supabase.com/docs/reference/cli/introduction
- **文档的 agent 入口**：CLI 参考页首提示 AI agents 使用 `llms.txt` 作为文档索引，指南页在相同路径追加 `.md` 获取 Markdown 版本。出处：https://supabase.com/docs/reference/cli/introduction

### 3.4 Vercel CLI

- **非交互与 agent 感知**：`--non-interactive` 用于 CI/CD、脚本和 agent 环境；文档写明 “When the CLI detects that it is running under an agent, non-interactive mode is the default.” 出处：https://vercel.com/docs/cli/global-options
- **清晰的退出码语义**：0 成功或帮助；1 运行失败（API 请求或部署构建失败）；2 用法错误（未知选项/子命令、缺参数或值、非法值）；`--help` 和裸命令组把帮助打到 stdout 并退出 0，不存在的命令路径帮助退出 2。出处：https://vercel.com/docs/cli/global-options
- **凭据与环境选择**：`--token`/`-t` 或 `VERCEL_TOKEN`（推荐环境变量，避免在进程列表和日志暴露；flag 优先）；`--scope`/`-S` 指定团队；`--project` 或 `VERCEL_PROJECT_ID`+`VERCEL_ORG_ID` 或 `.vercel` 链接，并给出优先级；`--cwd` 指定工作目录；`--no-color` 或 `NO_COLOR=1`；`--debug`/`-d` 详细输出。出处：https://vercel.com/docs/cli/global-options
- **面向 agent 的项目接入**：`vercel agent init`（可加 `--yes`）在当前项目生成带 Vercel 部署最佳实践的 `AGENTS.md`；另有 `vercel upgrade --dry-run --json` 等支持 dry-run 与 JSON 的命令。出处：https://vercel.com/docs/cli

### 3.5 Railway CLI

- **把 agent 支持做进安装与配置**：`curl -fsSL agents.railway.com | sh` 一步安装 CLI 并运行 `railway setup agent` 配置检测到的 agent 工具；另有 `railway mcp install` 配置 MCP、`railway skills install` 安装 Railway agent skills。出处：https://docs.railway.com/reference/cli-api ； https://docs.railway.com/agents
- **CLI 与 MCP 的分工立场**：Railway 文档在 “When to use each” 中写明：MCP 更适合 agent 原生的多步操作；CLI 更适合依赖本机状态的任务（当前目录部署 `railway up`、`railway run`、SSH、本地链接）；Agent Skills 可与两者同时安装，让 agent 自带 Railway 流程知识。出处：https://docs.railway.com/agents
- **非交互认证**：`railway login --browserless` 用于无浏览器环境；CI/CD 使用 `RAILWAY_TOKEN`（项目级）或 `RAILWAY_API_TOKEN`（账户/工作区级）替代交互登录。出处：https://docs.railway.com/reference/cli-api
- **安全与自动化参数**：`railway up --detach` 部署时不流式输出日志；`railway config plan` 预览配置变更；全局选项 `--json`、`-y/--yes`、`-h/--help`、`-V/--version`、`-s/--service`、`-e/--environment`。出处：https://docs.railway.com/reference/cli-api ； https://docs.railway.com/cli/global-options

### 3.6 案例特征归纳（【推断】）

把 5 个案例放在一起，可以看到几条反复出现的特征（这些是本文归纳，不是任一家文档的原话）：

1. **机器输出与人类输出分离**：`--json` + 字段过滤/`--jq`/NDJSON 流或输出文件是常见组合（`gh`、Supabase、Wrangler、Railway、Vercel）。
2. **显式非交互开关 + 环境检测**：`--yes`/`--non-interactive`/`--agent`/`--browserless` 与自动检测并存（Vercel、Supabase、Railway、Wrangler）。
3. **dry-run 是写入类命令的标配**：`wrangler deploy --dry-run`、`supabase pull --dry-run`、`vercel upgrade --dry-run --json`、`railway config plan`。
4. **凭据通过环境变量优先**：文档普遍列出 token 环境变量并提示参数暴露风险（Vercel、Wrangler、Supabase、Railway、gh）。
5. **文档面向 agent 开放**：`llms.txt`/`AGENTS.md`/SKILL.md 或 CLI 内置 `skill`/`agent` 命令（Supabase、Vercel、Railway、Cloudflare）。

---

## 四、常见反模式清单

> 每条先给结论，再区分事实依据与本文推断。反模式的“危害”部分主要是【推断】，但它依据的事实来源紧随其后。

| # | 反模式 | 为什么对 agent 有害 | 外部依据（访问日期 2026-12-18） |
| --- | --- | --- | --- |
| A1 | **默认交互、等待 stdin 或在非 TTY 下仍提示** | 【推断】agent 子进程没有 TTY，会挂起、超时或被误判为失败。 | 【事实】clig.dev 要求仅在交互 TTY 时提示；“If stdin is not an interactive terminal, skip prompting and just require those flags/args.” https://clig.dev/ ； Supabase “Piped answers are never read... need --yes”。https://supabase.com/docs/reference/cli/introduction |
| A2 | **始终输出颜色、动画、进度条、分页器到 stdout** | 【推断】破坏 JSON 解析、污染管道输入，导致 agent 把控制字符当数据。 | 【事实】clig.dev：非 TTY 不出动画、`NO_COLOR`、仅在交互终端才用分页器。https://clig.dev/ ； gh 提供 `NO_COLOR`、`GH_PAGER`；Vercel `--no-color`/`NO_COLOR=1`；Wrangler `FORCE_COLOR=0`。https://cli.github.com/manual/gh_help_environment ； https://vercel.com/docs/cli/global-options ； https://developers.cloudflare.com/workers/wrangler/system-environment-variables/ |
| A3 | **失败仍退出 0，或所有错误共用无文档的退出码 1** | 【推断】agent 与脚本无法区分成功/失败/用法错误，不会进入修正分支。 | 【事实】clig.dev：“Return zero exit code on success, non-zero on failure. Map the non-zero exit codes to the most important failure modes.” https://clig.dev/ ； gh 退出码 0/1/2/4；Vercel 0/1/2。https://cli.github.com/manual/gh_help_exit-codes ； https://vercel.com/docs/cli/global-options |
| A4 | **把日志、进度、调试信息混进 stdout** | 【推断】机器模式下无法直接解析；agent 可能把日志当结果。 | 【事实】clig.dev：机器可读输出走 stdout，日志/错误走 stderr。https://clig.dev/ ； Supabase `--debug` 输出到 stderr；gh `GH_DEBUG` 输出到 stderr。https://supabase.com/docs/reference/cli/introduction ； https://cli.github.com/manual/gh_help_environment |
| A5 | **只把人类表格当唯一输出，没有 `--json` 或稳定契约** | 【推断】每次输出格式变化都可能打断 agent 的解析与工具调用参数拼装。 | 【事实】clig.dev：支持 `--json` 供管道与程序使用。https://clig.dev/ ； gh `--json` 字段列表与 `--jq`。https://cli.github.com/manual/gh_pr_list |
| A6 | **一次性返回全量数据，无分页、无上限、无字段选择** | 【推断】迅速耗尽上下文与预算，agent 容易在无关内容上推理出错。 | 【事实】Anthropic：Claude Code 默认限制工具响应 25,000 token，建议分页/范围/过滤/截断与合理默认值。https://www.anthropic.com/engineering/writing-tools-for-agents ； gh `--limit` 默认 30；llms.txt “detail lives behind the links”。https://llmstxt.org/ |
| A7 | **列表接口默认返回大段正文/整页 HTML** | 【推断】agent 只想知道“有哪些页面/条目”时被迫吞下全文，后续还得二次调用取详情。 | 【事实】llms.txt 指出 HTML 页面夹杂导航、广告、JavaScript，转成干净文本困难且浪费 token。https://llmstxt.org/ ； Anthropic 建议返回高信号信息并控制响应体积。https://www.anthropic.com/engineering/writing-tools-for-agents |
| A8 | **错误只有不透明错误码、堆栈或泛化“失败了”** | 【推断】agent 无法知道改哪个参数、是否该重试、是否该换策略。 | 【事实】Anthropic：错误响应应清楚传达具体、可操作的改进建议，而非不透明错误码或 traceback。https://www.anthropic.com/engineering/writing-tools-for-agents ； clig.dev：重写错误为人类可读并给出下一步。https://clig.dev/ |
| A9 | **令牌只支持命令行参数且出现在输出/日志中** | 【推断】参数会出现在进程列表/日志里；agent 回显输出时还可能把密钥写进会话记录。 | 【事实】Vercel：推荐 `VERCEL_TOKEN` 环境变量，因为 `--token` 可能在进程列表和日志中可见。https://vercel.com/docs/cli/global-options ； clig.dev：密钥应仅通过凭据文件、管道等传入。https://clig.dev/ ； Wrangler `WRANGLER_LOG_SANITIZE` 默认 true。https://developers.cloudflare.com/workers/wrangler/system-environment-variables/ |
| A10 | **破坏性/写入操作无确认、无 dry-run，或失败后自动重放写请求** | 【推断】agent 会重试，容易造成重复创建、误覆盖或状态不明。 | 【事实】clig.dev：危险操作前确认、支持 `--dry-run` 与 `--force`、操作尽可能幂等。https://clig.dev/ ； Supabase `--dry-run` 打印完整披露且托管确认默认 No。https://supabase.com/docs/reference/cli/introduction ； Anthropic：工具注解应披露破坏性变更。https://www.anthropic.com/engineering/writing-tools-for-agents |
| A11 | **目标环境/项目/配置依赖隐式当前目录或全局状态，不可用参数覆盖** | 【推断】agent 并行处理多个项目或临时切换时可能操作错目标，且难以复原。 | 【事实】gh 提供 `GH_HOST`、`GH_CONFIG_DIR`；Vercel 提供 `--cwd`、`--scope`、`--project`；Railway 提供 `-s/--service`、`-e/--environment`；Supabase 提供 `--profile`、`--workdir`。https://cli.github.com/manual/gh_help_environment ； https://vercel.com/docs/cli/global-options ； https://docs.railway.com/cli/global-options ； https://supabase.com/docs/reference/cli/introduction |
| A12 | **只有人类文档，没有 `AGENTS.md`/`llms.txt`/`SKILL.md` 或 CLI 内 agent 指引** | 【推断】agent 需要读取冗长 README/源码才能上手，浪费上下文且易猜错用法。 | 【事实】llms.txt 提案与 AGENTS.md 的作用；Supabase `skill display`；Vercel `agent init`；Railway `skills install`。https://llmstxt.org/ ； https://agents.md/ ； https://supabase.com/docs/reference/cli/introduction ； https://vercel.com/docs/cli ； https://docs.railway.com/reference/cli-api |
| A13 | **机械地把每个后端 API 端点包装成一个命令/工具，缺少任务级抽象** | 【推断】工具数量膨胀、职责重叠，agent 难以选择正确命令并浪费调用轮次。 | 【事实】Anthropic：常见错误是“merely wrap existing software functionality or API endpoints”；建议构建少量聚焦高价值工作流的工具（如 `search_logs` 替代 `read_logs`）。https://www.anthropic.com/engineering/writing-tools-for-agents |
| A14 | **只提供 MCP 而不提供 CLI/CLI 文档，或连接大量未使用的 MCP 服务器** | 【推断】MCP 工具定义与说明会常驻上下文、抬高成本，且无法利用本地 shell 组合。 | 【事实】Claude Code 文档：有 CLI 时通常最易接入；已连接 MCP 服务器即使不用也会把工具名和说明加入上下文，建议关闭不需要的。https://code.claude.com/docs/en/best-practices ； Anthropic：多数 MCP 客户端预加载所有工具定义，工具很多时消耗大量 token。https://www.anthropic.com/engineering/code-execution-with-mcp |

---

## 五、评分与取证方法说明

### 5.1 评分准备

1. **准备隔离环境**：测试服务器/测试项目/测试账号，避免写操作影响真实数据；记录被测 CLI 版本（`--version` 或包版本）与操作系统。
2. **关闭人类辅助**：在无 TTY 的子进程中执行（管道、CI runner、脚本重定向 stdin），并分别在有/无 `NO_COLOR`、有/无 `--json` 下观察。
3. **保留原始证据**：每条命令记录：完整命令、标准输出、标准错误、退出码、耗时、是否挂起（设短超时）。不要把 token 写入报告（脱敏为 `***`）。
4. **只看外部行为**：不读源码也能完成评分；如确需查文档，只作为“文档与 agent 集成（D10）”证据，不用文档承诺代替实际行为。

### 5.2 每个维度的取证清单

| 维度 | 建议执行的最小取证动作 | 要记录的证据 |
| --- | --- | --- |
| D1 可发现性与自描述 | 运行 `<cli> --help`、每个主要子命令 `--help`、未知子命令、缺必填参数；查看仓库根目录与文档站是否有 `AGENTS.md`/`llms.txt`/`SKILL.md` | 帮助是否含示例/边界/环境变量；错误时是否有修正建议；agent 入口文件是否存在 |
| D2 输出契约与可解析性 | 同一只读命令分别用人类模式与 `--json` 运行；管道/重定向下运行；触发一个错误看错误输出格式 | stdout 能否 `JSON.parse`；stderr 是否为空；有无 ANSI 转义；错误是否结构化；字段是否有文档 |
| D3 错误语义与退出码 | 依次制造：缺参数、未知子命令、无凭据、无效凭据、无权限、不存在资源、冲突、服务不可达 | 每种场景的退出码、错误文本、是否含堆栈/密钥、是否给出下一步建议 |
| D4 非交互与自动化 | 在无 TTY 下运行所有主要读写命令（含登录/登出）；关闭 stdin；检查是否会开浏览器/分页器 | 是否挂起/超时；需要哪些开关；缺开关时是否快速失败并提示所需 flag |
| D5 幂等与安全写入 | 对写命令运行 `--dry-run`/`plan` 并与真实执行对比；重复执行同一写命令；模拟并发编辑/版本冲突；断网或超时后观察是否自动重试 | dry-run 是否预览具体变更；默认确认值；冲突是否被检测且不自动重试；重复执行结果 |
| D6 上下文效率 | 拉取默认列表与单条详情，统计行数/字节数/大致 token；请求超大内容 | 默认 limit；列表是否含全文；是否提供字段/过滤/截断提示；流式或详略选项 |
| D7 认证与多环境 | 分别以 flag、env、配置文件提供凭据，检查优先级与是否回写；切换两个目标环境；检查配置文件权限；查看 debug 输出是否含 token | 优先级行为；目标选择参数；权限位；输出/日志脱敏；登出对远端令牌的影响说明 |
| D8 组合与批处理 | 尝试 stdin/`-`/`--input`；尝试分页/批量；把 JSON 输出接 `jq` 做一次字段提取；检查 `--cwd`/配置覆盖 | 是否支持 `-`；分页/批量参数；管道是否成功；多步任务能否一次完成 |
| D9 可观测性与调试 | 在 `--json` 上叠加 `--debug`/日志级别；触发失败查看日志去向与字段 | stdout 是否仍可解析；日志是否走 stderr/文件；是否含请求 ID、状态、耗时；是否脱敏 |
| D10 文档与 agent 集成 | 检查仓库与文档站的 agent 入口；运行 CLI 内 `skill`/`agent` 类命令（如有）；对照帮助与文档是否一致 | 入口类型与覆盖面；是否随版本分发；是否说明 CLI/MCP 分工；是否有评测/示例 |

### 5.3 评分记录模板

```markdown
### 被测 CLI：<name> <version>　评测日期：YYYY-MM-DD　环境：<OS / 无 TTY 方式>

| 维度 | 分数 (0-3) | 证据命令 | 关键输出/行为摘录（脱敏） | 备注/缺口 |
| --- | --- | --- | --- | --- |
| D1 可发现性与自描述 |  |  |  |  |
| D2 输出契约与可解析性 |  |  |  |  |
| D3 错误语义与退出码 |  |  |  |  |
| D4 非交互与自动化 |  |  |  |  |
| D5 幂等与安全写入 |  |  |  |  |
| D6 上下文效率 |  |  |  |  |
| D7 认证与多环境 |  |  |  |  |
| D8 组合与批处理 |  |  |  |  |
| D9 可观测性与调试 |  |  |  |  |
| D10 文档与 agent 集成 |  |  |  |  |
| 合计 | /30 |  |  |  |

评分规则：取“最高且该等级全部行为均观察到”的等级；证据不足记 `?`；每条证据附命令与日期。
```

### 5.4 结果解读建议（【推断】，供产品经理按场景调整）

- 默认**等权**计算总分（每维 0–3，满分 30）。若产品定位偏“只读查询助手”，可提高 D1/D2/D3/D6 的权重；若会执行写操作，D4/D5/D7 应设为一票否决类门槛（例如 D5 ≤ 1 时不应开放自动写入）。
- 分数解释建议：单维 0 分表示存在明确阻塞性缺口；1 分表示可用但需要人补足；2 分表示可独立支持大多数 agent 任务；3 分表示有超出常规的 agent 适配设计。
- 不要将不同 CLI 的分数当作排行榜：功能范围、危险等级和用户群不同，分数只用于定位改进优先级。
- 后续验证建议（【待验证】）：本文引用的文档描述的是截至 2026-12-18 的**宣称行为**；实际使用时仍应对关键命令做一次简短实测，确认文档与实际一致（尤其是非 TTY 行为、退出码和 JSON 字段）。

---

## 专题：MCP 与 CLI 的关系（何时 CLI + 技能文档已足够，何时需要 MCP 封装）

### 已检索到的公开事实（访问日期 2026-12-18）

1. **Claude Code 官方文档的立场**：如果目标系统有 CLI，那通常是最容易的接入方式；安装了 `gh` 并登录后，Claude 无需额外解释就能开 PR、读 review 评论；对没见过的 CLI，指向 `--help` 就够了；**没有 CLI 的系统才用 MCP**。同时提醒：已连接的 MCP 服务器即使未被使用，也会把工具名与说明加入上下文，建议关闭不需要的。来源：https://code.claude.com/docs/en/best-practices
2. **Anthropic《Writing effective tools for agents》**：好的工具不是机械包装 API，而是围绕高价值工作流做少量清晰、可组合的工具；工具描述本身就是上下文，需要 prompt-engineer；MCP 工具注解可披露 open-world 访问或破坏性操作。来源：https://www.anthropic.com/engineering/writing-tools-for-agents
3. **Anthropic《Code execution with MCP》**：多数 MCP 客户端把所有工具定义预加载进上下文，工具很多时会消耗大量 token（文中示例 150,000 → 2,000 tokens 的节省来自按需加载与在代码中过滤）；渐进披露、`search_tools` 的 detail 级别、代码执行环境（需沙箱）是缓解手段；Skills 可持久化可复用能力。来源：https://www.anthropic.com/engineering/code-execution-with-mcp
4. **Anthropic《Agent Skills》**：skill 是包含 `SKILL.md`（YAML frontmatter 的 `name`、`description`）的目录，通过渐进披露按需加载；skill 可包含供 agent 执行或参考的代码；Skills 被期待与 MCP 互补（教 agent 完成涉及外部工具的更复杂工作流）。来源：https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills
5. **MCP 官方定义**：MCP 是连接 AI 应用与外部系统（数据源、工具、工作流）的开源标准；官方文档索引通过 `llms.txt` 暴露，并提供 Build with Agent Skills 文档。来源：https://modelcontextprotocol.io/docs/getting-started/intro
6. **Railway 的具体分工**：MCP 更适合 agent 原生多步操作；CLI 更适合依赖本机状态的任务（当前目录部署、`railway run`、SSH、本地链接）；Agent Skills 与二者并行安装提供流程知识。来源：https://docs.railway.com/agents
7. **主流 CLI 的实际选择**：Supabase 内置 `skill display` 并在文档提供 `llms.txt`/`.md`；Vercel 提供 `vercel agent init` 生成 `AGENTS.md` 且 CLI 自动检测 agent 并默认非交互；Railway 同时提供 `railway skills install` 与 `railway mcp install`。来源：https://supabase.com/docs/reference/cli/introduction ； https://vercel.com/docs/cli ； https://vercel.com/docs/cli/global-options ； https://docs.railway.com/reference/cli-api

### 判断：何时 CLI + 技能文档已足够，何时考虑 MCP（【推断】）

**CLI + 技能文档（`SKILL.md` / `AGENTS.md` / `llms.txt` + `--help`）已足够的信号：**

- 目标环境本来就有 shell 与本地文件系统，agent 能直接执行命令（如编码 agent 在开发机上工作）。
- 能力边界清晰、命令数量不大，且 CLI 满足本文 D1–D9（有 `--help`、结构化输出、明确退出码、非交互、dry-run）。
- 任务依赖本机状态（当前目录、本地文件、本地构建、SSH、git 状态等）——Railway 文档也把这类任务划给 CLI。
- 需要通过 shell 管道与现有工具（`jq`、`grep`、`git`、测试命令）组合，或需要在运行前让人审查实际命令。
- 希望零额外基础设施：不需要再部署/运行一个 MCP 服务器，也不需要维护工具 schema 的重复副本。

**考虑增加 MCP 封装（或在 CLI 之外提供 MCP）的信号：**

- 宿主环境没有 shell/本地进程能力，或不允许执行任意命令（如仅支持远程工具的聊天客户端、移动端、受限 IDE）。
- 需要跨客户端标准化接入与 OAuth/权限授权流程，希望用户通过宿主 UI 管理工具授权。
- 希望为 agent 提供带明确参数 schema、工具注解（只读/破坏性/open-world）与审批界面的任务级工具，而不是让 agent 在 shell 里拼命令。
- 有多个 agent/客户端共用同一能力，且都希望“开箱即用”而不必各自安装 CLI 和写技能文档。
- 需要工具调用层面的结构化审批、审计或细粒度权限控制。

**折中做法（【推断】）**：

- 先建设好 CLI（可发现、JSON 契约、非交互、退出码、dry-run）并配套 `SKILL.md`/`AGENTS.md`/`llms.txt`；这通常成本最低，也同时服务人类与自动化。
- 若之后再需要 MCP，优先把 MCP 做成**任务级薄封装**（调用同一套 CLI/核心逻辑），而不是把每个底层 API 端点逐一暴露；避免复制两套行为导致漂移。
- 控制 MCP 暴露的工具数量与描述体积，必要时按需加载（参考 Anthropic 的渐进披露与 `search_tools` 思路）；不要把长流程说明全塞进工具定义。

---

## 附录：来源清单（全部访问于 2026-12-18）

| 来源 | URL | 类型 | 本文用途 |
| --- | --- | --- | --- |
| Anthropic Engineering, *Writing effective tools for agents — with agents* (2025-09-11) | https://www.anthropic.com/engineering/writing-tools-for-agents | 一手官方 | 工具描述、错误可操作性、token 效率、response_format、任务级抽象、工具注解 |
| Anthropic Engineering, *Code execution with MCP* (2025-11-04) | https://www.anthropic.com/engineering/code-execution-with-mcp | 一手官方 | MCP 上下文开销、渐进披露、Skills 持久化、沙箱复杂度 |
| Anthropic Engineering, *Equipping agents for the real world with Agent Skills* (2025-10-16) | https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills | 一手官方 | SKILL.md 结构、渐进披露、与 MCP 互补 |
| Claude Code Docs, *Best practices for Claude Code* | https://code.claude.com/docs/en/best-practices | 一手官方 | CLI 优先、`--help`、无 CLI 才用 MCP、MCP 上下文成本 |
| CLI Guidelines (clig.dev) | https://clig.dev/ | 社区规范 | 退出码、stdout/stderr、`--json`、TTY/`--no-input`、dry-run/确认、NO_COLOR、密钥传递 |
| GitHub CLI Manual — exit codes | https://cli.github.com/manual/gh_help_exit-codes | 一手官方 | gh 退出码 |
| GitHub CLI Manual — environment | https://cli.github.com/manual/gh_help_environment | 一手官方 | GH_TOKEN、GH_PROMPT_DISABLED、GH_PAGER、NO_COLOR、GH_DEBUG、GH_HOST、GH_CONFIG_DIR 等 |
| GitHub CLI Manual — `gh pr list` | https://cli.github.com/manual/gh_pr_list | 一手官方 | `--json` 字段、`--jq`、`--template`、`--limit` |
| GitHub CLI Manual — `gh api` | https://cli.github.com/manual/gh_api | 一手官方 | `--paginate`、`--slurp`、`--jq`、`--input`、`--cache`、`--silent` |
| Cloudflare Docs — Wrangler commands (Workers) | https://developers.cloudflare.com/workers/wrangler/commands/workers/ | 一手官方 | `--dry-run`、`--strict`、`--temporary`、`--yes`、`--show-interactive-dev-session`、日志级别 |
| Cloudflare Docs — Wrangler system environment variables | https://developers.cloudflare.com/workers/wrangler/system-environment-variables/ | 一手官方 | `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`、`WRANGLER_LOG*`、`WRANGLER_OUTPUT_FILE_PATH`、`FORCE_COLOR` |
| Supabase Docs — CLI Reference Introduction | https://supabase.com/docs/reference/cli/introduction | 一手官方 | 全局 flags、`skill display`、`pull --dry-run`/`--yes`、JSON/stream-json、`--debug`、认证与 CI 路径、llms.txt 提示 |
| Supabase Docs — `supabase skill` | https://supabase.com/docs/reference/cli/supabase-skill | 一手官方 | `supabase skill display` 的 agent 指引 |
| Vercel Docs — CLI Overview | https://vercel.com/docs/cli | 一手官方 | `vercel agent init`、`vercel upgrade --dry-run --json`、CI/CD 令牌说明 |
| Vercel Docs — CLI Global Options | https://vercel.com/docs/cli/global-options | 一手官方 | `--non-interactive` 与 agent 检测、退出码、`--token`/`VERCEL_TOKEN`、`--scope`、`--project`、`--cwd`、`--no-color`、`--debug` |
| Railway Docs — CLI | https://docs.railway.com/reference/cli-api | 一手官方 | agent 安装、`--browserless`、`RAILWAY_TOKEN`/`RAILWAY_API_TOKEN`、`--detach`、`config plan`、全局选项 |
| Railway Docs — Global Options | https://docs.railway.com/cli/global-options | 一手官方 | `--json`、`--yes`、`--help`、`--version`、`--service`、`--environment` |
| Railway Docs — Agents | https://docs.railway.com/agents | 一手官方 | MCP/CLI/Agent Skills 的分工 |
| AGENTS.md | https://agents.md/ | 开放格式官网 | AGENTS.md 的定位与作用 |
| llms.txt (v2.1) | https://llmstxt.org/ | 开放提案 | LLM 友好文档索引、Markdown 版本、控制上下文体积 |
| Model Context Protocol Docs — Intro | https://modelcontextprotocol.io/docs/getting-started/intro | 一手官方 | MCP 定义与生态 |

### 检索限制说明

- 本次优先通过 HTTP 抓取上述一手页面；部分站点无法使用内建网页抓取工具而改用 `curl` 读取同一公开 URL。所有列入上表的 URL 均已实际抓取到内容（2026-12-18）。
- **未找到可核实来源/未纳入**：Stripe CLI 导航中出现的 “Agent setup” 对应页面在直接访问 `/cli/agent` 时返回 404，本文未引用 Stripe 的 agent 配置细节；其他未在本次抓取中成功核验的页面也未作为依据。若后续需要补充，可再单独调研 Stripe、GitLab、AWS 等 CLI 的 agent 集成做法。
