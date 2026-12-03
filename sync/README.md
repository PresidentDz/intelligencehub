# 知序本地同步客户端（zhixu-sync）

把知识空间双向同步到本地 Markdown 文件夹，用 VS Code、Typora、Obsidian 等编辑器离线编辑，联网后自动写回数据库。

## 当前能力

- 首次登录后在本地建立 `.zhixu/` 同步清单
- 拉取服务器页面为 Markdown，按知识库目录自动建立文件夹
- 本地编辑后推送到服务器（标题、正文、图标）
- 服务器改动自动拉取，包括标题变化导致的文件重命名
- 服务器端移动/重排页面时同步本地文件路径；本地重命名文件按 front matter id 识别，不会恢复出重复文件
- 两侧同时修改时生成冲突副本，不静默覆盖
- 本地删除文件默认从服务器恢复；服务器删除页面时把本地文件移到 `.zhixu/trash/`
- `--watch` 常驻监听本地变化，每 30 秒拉取一次远端更新
- 断网时同步失败但保留本地修改，恢复网络后再次运行即可补推

## 开发环境运行

需要 Node.js 20+。

```bash
cd sync
npm install

# 登录并绑定空间（会创建一年期访问令牌）
npx tsx src/cli.ts login --vault ~/kb-vault --server http://localhost:8765 --space 2

# 首次同步
npx tsx src/cli.ts sync --vault ~/kb-vault

# 常驻监听
npx tsx src/cli.ts sync --vault ~/kb-vault --watch
```

也可以把 `tsx src/cli.ts` 替换成 `npm start --`，或直接使用 package.json 里的脚本。

## 命令

| 命令 | 作用 |
| --- | --- |
| `login` | 用账号密码登录、创建访问令牌并保存配置 |
| `sync` | 执行一次双向同步 |
| `sync --watch` | 常驻监听本地文件并定期拉取远端 |
| `sync --full` | 本次强制拉取所有页面正文（用于修复本地缓存） |
| `status` | 查看本地改动、远端更新、冲突和未跟踪文件 |
| `resolve --page <id> --keep local\|server` | 解决冲突：保留本地版本或服务器版本 |

登录时如果没有传 `--username/--password`，会交互式输入；密码不会写入磁盘。

## 本地文件布局

```
kb-vault/
├─ 产品发布检查清单.md
├─ 设计规范.md
├─ 产品与设计/
│  └─ 需求评审.md
└─ .zhixu/
   ├─ config.json        # 服务器地址、空间 ID、访问令牌（0600）
   ├─ manifest.json      # 页面 ID ↔ 路径、上次同步 revision 和内容 hash
   ├─ conflicts/         # 冲突时保存的服务器版本
   └─ trash/             # 服务器删除页面时保留的本地文件
```

每个 Markdown 文件带有同步用的 front matter：

```markdown
---
id: 123
revision: 7
icon: "📘"
---

# 页面标题

正文……
```

标题以正文第一个 H1 为准，没有 H1 时使用文件名。**不要手动修改 `id/revision`**，其余内容可以正常编辑。

## 冲突与删除策略

- **两侧都改**：保留本地文件，服务器版本写入 `.zhixu/conflicts/`，并在 `manifest.json` 标记 `conflict: true`。运行 `status` 可以看到，`resolve` 选择保留哪一边。
- **本地删文件**：默认从服务器恢复（保守策略），不会删除数据库页面。
- **服务器删页面**：本地文件移到 `.zhixu/trash/<时间戳>/`，不会直接删除。
- **本地新建文件**：当前版本只提示、不自动建页；新建页面请在网页端完成，或等待后续版本。

## 当前限制

- 本地新建页面、本地删除同步尚未完成（M5）；本地移动/重命名会按 front matter id 识别，并归位到服务器标题对应的路径。
- Markdown 保真度受编辑器 schema 限制：只支持 H1–H3、列表、待办、引用、代码块、表格、图片、@提及等；H4–H6 会压成 H3，schema 外的语法会丢失。
- 图片建议使用服务器 URL；本地相对路径图片尚未自动上传。
- 不要把 vault 放进 iCloud/Dropbox 等云盘后在多台机器同时运行客户端。
- 目前是开发模式（`tsx`）。Windows/macOS 单文件二进制、开机自启和签名在后续里程碑处理。

## 安全

- 访问令牌只保存在 `.zhixu/config.json`（POSIX 下 `0600`），网页端可以随时撤销。
- 令牌分为读写和只读：只读令牌只能拉取内容，任何写操作都会被服务器拒绝。
- 修改密码会自动撤销该账号的所有访问令牌。
- 令牌等同于账号权限，请勿提交到 Git 或共享给他人。
- vault 内的 Markdown 是明文，注意设备与目录权限。
