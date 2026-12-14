import { createInterface } from 'node:readline';
import { ApiClient, cookieValue } from '../http.js';
import { resolveServer } from '../runtime.js';
import { configPath, isValidToken, writeConfig, clearStoredToken } from '../config.js';
import { authError, networkError, usageError } from '../errors.js';
import { emitSuccess } from '../output.js';

async function readPassword(context) {
  if (Object.hasOwn(context.options, 'password')) return context.options.password;
  if (context.env.KB_PASSWORD !== undefined) return context.env.KB_PASSWORD;

  const { stdin, stdout } = context;
  if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
    let input = '';
    for await (const chunk of stdin) {
      input += chunk.toString('utf8');
      if (input.includes('\n')) break;
    }
    const line = input.split(/\r?\n/, 1)[0];
    if (!line) throw usageError('缺少密码；可使用 KB_PASSWORD 或交互式输入');
    return line;
  }

  stdout.write('密码: ');
  return new Promise((resolve, reject) => {
    let value = '';
    const previousRaw = stdin.isRaw;
    const finish = (error) => {
      stdin.removeListener('data', onData);
      stdin.removeListener('end', onEnd);
      if (typeof stdin.setRawMode === 'function') stdin.setRawMode(Boolean(previousRaw));
      stdin.pause();
      stdout.write('\n');
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk) => {
      const text = chunk.toString('utf8');
      for (const character of text) {
        if (character === '\u0003') {
          finish(usageError('已取消登录'));
          return;
        }
        if (character === '\r' || character === '\n') {
          finish();
          return;
        }
        if (character === '\u007f' || character === '\b') {
          value = value.slice(0, -1);
        } else {
          value += character;
        }
      }
    };
    const onEnd = () => finish(usageError('缺少密码；可使用 KB_PASSWORD 或交互式输入'));
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
    stdin.on('end', onEnd);
  });
}

function usernameOf(user) {
  return user && typeof user.username === 'string' ? user.username : '';
}

function displayNameOf(user) {
  return user && typeof user.name === 'string' && user.name ? user.name : usernameOf(user);
}

export async function login(context) {
  const username = String(context.options.username ?? '').trim();
  if (!username) throw usageError('缺少 --username（账号不能为空）');
  const password = await readPassword(context);
  const serverInfo = await resolveServer({
    options: context.options,
    env: context.env,
    home: context.home
  });
  const publicClient = new ApiClient({
    apiBase: serverInfo.apiBase,
    fetchImpl: context.fetchImpl
  });

  const signedIn = await publicClient.request('POST', '/auth/login', {
    auth: false,
    body: { username, password }
  });
  const session = cookieValue(signedIn.headers, 'kb_session');
  if (!session) throw networkError('登录响应缺少 kb_session Cookie', signedIn.status);

  const created = await publicClient.request('POST', '/tokens', {
    auth: false,
    cookie: `kb_session=${session}`,
    body: { name: 'kb-cli', scope: 'write' }
  });
  const token = created.data?.token;
  if (!isValidToken(token)) throw networkError('令牌创建响应格式异常', created.status);

  let cleanupError = null;
  try {
    await publicClient.request('POST', '/auth/logout', {
      auth: false,
      cookie: `kb_session=${session}`
    });
  } catch (error) {
    cleanupError = error;
  }
  if (cleanupError) {
    throw new (cleanupError.constructor)(
      cleanupError.code,
      '登录成功但临时会话清理失败，令牌未保存；请检查服务后重试',
      cleanupError.status
    );
  }

  await writeConfig(
    {
      server: serverInfo.server,
      token
    },
    { home: context.home }
  );

  const user = signedIn.data?.user || null;
  const data = {
    user,
    server: serverInfo.server,
    stored: true
  };
  emitSuccess(
    context,
    data,
    `已登录 ${displayNameOf(user)}（${usernameOf(user)}），配置已保存到 ${configPath(context.home)}`
  );
}

export async function whoami(context) {
  if (!context.runtime) {
    const { authenticated } = await import('./common.js');
    const resolved = await authenticated(context);
    context.runtime = resolved.runtime;
    context.client = resolved.client;
  }
  const result = await context.client.request('GET', '/auth/me');
  const user = result.data?.user;
  if (!user) throw authError('访问令牌无效、已过期或已撤销', 401);
  const data = { user, server: context.runtime.server };
  emitSuccess(
    context,
    data,
    `${usernameOf(user)}\t${displayNameOf(user)}\t${user.role || ''}\t${context.runtime.server}`
  );
}

export async function logout(context) {
  const serverInfo = await resolveServer({
    options: context.options,
    env: context.env,
    home: context.home
  });
  await clearStoredToken({ home: context.home });
  const data = {
    server: serverInfo.server,
    stored: false,
    revokedOnServer: false
  };
  emitSuccess(context, data, '已清除本地凭据；服务端令牌未撤销（revokedOnServer: false）');
}
