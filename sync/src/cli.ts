#!/usr/bin/env node
import path from 'node:path'
import { parseArgs } from 'node:util'
import { login } from './login'
import { resolveConflict, status, syncOnce, watchVault, formatResult } from './sync'
import { errorMessage } from './util'

const HELP = `
知序本地 Markdown 同步客户端

用法：
  zhixu-sync login  --vault <目录> --server <地址> --space <空间ID> [--username 账号]
  zhixu-sync sync   --vault <目录> [--watch] [--full]
  zhixu-sync status --vault <目录>
  zhixu-sync resolve --vault <目录> --page <页面ID> --keep local|server

选项：
  -v, --vault <目录>      本地 Markdown 文件夹，默认当前目录
      --server <地址>     服务器地址，如 https://kb.example.com
      --space <ID>        知识空间 ID
      --token <令牌>      直接使用已有的访问令牌（也可用 KB_TOKEN）
  -u, --username <账号>   登录账号（也可用 KB_USERNAME）
  -p, --password <密码>   登录密码（也可用 KB_PASSWORD）
  -w, --watch             持续监听本地文件并定期拉取远端更新
      --full              本次同步强制全量拉取页面内容
      --page <ID>         resolve 的页面 ID
      --keep <local|server> resolve 时保留哪一边
  -h, --help              显示帮助

环境变量：KB_VAULT、KB_SERVER、KB_SPACE、KB_TOKEN、KB_USERNAME、KB_PASSWORD
`.trim()

async function main(): Promise<void> {
  const parsed = parseArgs({
    allowPositionals: true,
    options: {
      vault: { type: 'string', short: 'v' },
      server: { type: 'string' },
      space: { type: 'string' },
      token: { type: 'string' },
      username: { type: 'string', short: 'u' },
      password: { type: 'string', short: 'p' },
      watch: { type: 'boolean', short: 'w' },
      full: { type: 'boolean' },
      once: { type: 'boolean' },
      page: { type: 'string' },
      keep: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  const values = parsed.values
  const command = parsed.positionals[0] ?? 'sync'
  const vault = path.resolve(values.vault ?? process.env.KB_VAULT ?? process.cwd())

  if (values.help || command === 'help') {
    console.log(HELP)
    return
  }

  if (command === 'login') {
    const space = values.space ?? process.env.KB_SPACE
    await login(vault, {
      server: values.server,
      spaceId: space == null || space === '' ? undefined : Number(space),
      token: values.token,
      username: values.username,
      password: values.password,
    })
    return
  }

  if (command === 'sync') {
    if (values.watch) {
      await watchVault(vault)
      return
    }
    const output = formatResult(await syncOnce(vault, { full: Boolean(values.full) }))
    if (output) console.log(output)
    return
  }

  if (command === 'status') {
    console.log(await status(vault))
    return
  }

  if (command === 'resolve') {
    const pageId = Number(values.page)
    if (!Number.isInteger(pageId) || pageId <= 0) throw new Error('--page 必须是有效的页面 ID')
    if (values.keep !== 'local' && values.keep !== 'server') throw new Error('--keep 必须是 local 或 server')
    await resolveConflict(vault, pageId, values.keep)
    console.log(`已处理页面 ${pageId}（保留${values.keep === 'local' ? '本地' : '服务器'}版本）`)
    if (values.keep === 'local') console.log('请运行 sync 把本地版本推送到服务器。')
    return
  }

  console.error(`未知命令：${command}\n`)
  console.log(HELP)
  process.exitCode = 1
}

main().catch((error) => {
  console.error(`错误：${errorMessage(error)}`)
  process.exitCode = 1
})
