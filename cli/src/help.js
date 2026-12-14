import { usageError } from './errors.js';

const ROOT = `知序知识库 CLI

用法：
  kb [全局选项] <命令> [参数]

命令：
  login                 用账号密码登录并保存 write 访问令牌
  whoami                显示当前令牌对应的用户
  logout                清除本地访问令牌
  search <query>        搜索页面标题和正文
  page get <pageKey>    读取页面详情和 HTML 正文
  page list             列出空间页面
  page create           新建页面
  page update           更新页面标题和/或正文
  comment list          列出评论线程
  comment add           新增评论或回复
  comment delete        删除评论
  help [command]        显示帮助

全局选项（可放在子命令前或后）：
  --server <url>        服务地址；默认 KB_SERVER > 配置 > http://localhost:8765
  --token <token>       访问令牌；默认 KB_TOKEN > 配置
  --json                输出机器可读 JSON 信封
  --help, -h            显示帮助

服务地址可写 http://host 或 http://host/api，两者都会规范化为同一 API 根地址。
--content 与读取到的内容都是服务端存储的 HTML，不做 Markdown 转换。

示例：
  kb login --server http://localhost:8765 --username admin
  kb search "发布流程" --limit 10 --json
  kb page get <pageKey> --json
  kb page update <pageKey> --title "新标题" --json
  kb comment add <pageKey> --body "收到" --json
`;

const PAGE = `用法：
  kb page get <pageKey> [全局选项]
  kb page list --space <spaceKey> [全局选项]
  kb page create --space <spaceKey> --title <title> [--parent <pageKey>] [--content <html> | --content-file <path>] [全局选项]
  kb page update <pageKey> (--title <title> | --content <html> | --content-file <path>) [--revision <n>] [全局选项]

子命令：
  get       读取页面详情，请求带 sync=true，不制造“最近访问”记录
  list      返回空间内未删除页面的扁平列表
  create    创建页面；正文默认空串，内容为 HTML
  update    更新标题和/或正文；未提供的字段保留原值，省略 icon

说明：
  pageKey 可为公开页面 key 或数字 ID；spaceKey 可为空间公开 key 或数字 ID。
  update 未给 --revision 时自动读取当前 revision；显式 revision 用于并发控制。
  服务端清洗 HTML，get 返回服务端实际存储的内容。

示例：
  kb page list --space 4 --json
  kb page create --space 4 --title "运行手册" --content "<p>正文</p>"
  kb page update abc123 --title "新标题"
`;

const COMMENT = `用法：
  kb comment list <pageKey> [全局选项]
  kb comment add <pageKey> --body <text> [--reply-to <commentKey>] [全局选项]
  kb comment delete <commentKey> [全局选项]

子命令：
  list      返回根评论及嵌套 replies
  add       新增评论或回复；--reply-to 作为 parentPublicId 发送
  delete    按公开评论键删除，不弹交互确认

说明：
  commentKey 为公开评论 key；空白正文在本地拒绝。

示例：
  kb comment list abc123 --json
  kb comment add abc123 --body "收到" --json
  kb comment add abc123 --body "同意" --reply-to cdef456 --json
`;

const LOGIN = `用法：
  kb login [--server <url>] --username <name> [--password <pwd>] [全局选项]

说明：
  密码优先级为 --password > KB_PASSWORD > 交互式隐藏输入。
  登录会创建名为 kb-cli、scope 为 write 的访问令牌，并结束临时网页会话。
  令牌只写入 ~/.kb/config.json，不输出、不写入密码或 Cookie。
  --password 可能出现在进程列表中，优先使用 KB_PASSWORD 或交互输入。
`;

const WHOAMI = `用法：
  kb whoami [全局选项]

使用当前令牌请求 /api/auth/me，显示用户名、姓名和服务地址。
`;

const LOGOUT = `用法：
  kb logout [全局选项]

只清除本地配置中的 token，不撤销服务端令牌。
如需撤销服务端 PAT，请到网页个人中心操作。
`;

const SEARCH = `用法：
  kb search <query> [--limit <1..50>] [全局选项]

说明：
  查询词会原样交给服务端；纯空白查询在本地拒绝。
  默认返回前 20 条，--limit 仅做本地截断，最大 50。
  没有命中是成功，结果为空数组。

示例：
  kb search "发布流程" --limit 10 --json
`;

const GET = `用法：
  kb page get <pageKey> [全局选项]

返回页面元数据、revision 和服务端存储的 HTML 正文。
请求固定带 sync=true，不会制造“最近访问”记录。
`;

const LIST = `用法：
  kb page list --space <spaceKey> [全局选项]

返回扁平页面列表，每项含 id、publicId、parentId、title、icon、position，不含正文。
`;

const CREATE = `用法：
  kb page create --space <spaceKey> --title <title> [--parent <pageKey>] [--content <html> | --content-file <path>] [全局选项]

说明：
  --title 去空白后不能为空；未给正文时写入空串。
  --content 与 --content-file 互斥，内容按 UTF-8 读取，均为 HTML。
  --parent 会先解析父页面数字 ID。
`;

const UPDATE = `用法：
  kb page update <pageKey> (--title <title> | --content <html> | --content-file <path>) [--revision <n>] [全局选项]

说明：
  至少提供标题或正文之一；未提供字段保留当前值，icon 始终由服务端保留。
  未给 --revision 时自动读取当前 revision；显式 0 合法。
  409 冲突不重试；可重新 page get 后再决定是否更新。
`;

const COMMENT_LIST = `用法：
  kb comment list <pageKey> [全局选项]

返回服务端组装的根评论与嵌套 replies，保留字段名。
`;

const COMMENT_ADD = `用法：
  kb comment add <pageKey> --body <text> [--reply-to <commentKey>] [全局选项]

正文会去前后空白；纯空白正文在本地拒绝。
--reply-to 会转换为请求体 parentPublicId。
`;

const COMMENT_DELETE = `用法：
  kb comment delete <commentKey> [全局选项]

按公开评论键删除评论，不读取评论内容，也不等待确认输入。
`;

const HELP_BY_COMMAND = Object.freeze({
  login: LOGIN,
  whoami: WHOAMI,
  logout: LOGOUT,
  search: SEARCH,
  page: PAGE,
  'page.get': GET,
  'page.list': LIST,
  'page.create': CREATE,
  'page.update': UPDATE,
  comment: COMMENT,
  'comment.list': COMMENT_LIST,
  'comment.add': COMMENT_ADD,
  'comment.delete': COMMENT_DELETE
});

export function helpTextFor(words) {
  if (!words.length) return ROOT;
  if (words[0] === 'help') return ROOT;
  const root = words[0];
  if (!['login', 'whoami', 'logout', 'search', 'page', 'comment'].includes(root)) {
    throw usageError(`未知帮助主题 ${words.join(' ')}。运行 kb --help 查看用法`);
  }
  if (words.length === 1) return HELP_BY_COMMAND[root];
  if (words.length === 2 && Object.hasOwn(HELP_BY_COMMAND, `${root}.${words[1]}`)) {
    return HELP_BY_COMMAND[`${root}.${words[1]}`];
  }
  throw usageError(`未知帮助主题 ${words.join(' ')}。运行 kb --help 查看用法`);
}

export function invocationHelp(parsed) {
  if (!parsed.command || parsed.command === 'help') return ROOT;
  return HELP_BY_COMMAND[parsed.command] || ROOT;
}

export { ROOT };
