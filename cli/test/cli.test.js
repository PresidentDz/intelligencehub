import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/main.js';
import { configPath, readConfig, writeConfig } from '../src/config.js';
import { httpError } from '../src/errors.js';

const WRITE_TOKEN = 'b'.repeat(64);
const READ_TOKEN = 'c'.repeat(64);

function sink() {
  let value = '';
  return {
    write(chunk) {
      value += String(chunk);
      return true;
    },
    get value() {
      return value;
    }
  };
}

async function temporaryHome(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'kb-cli-home-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  return home;
}

async function startStub(t, handler) {
  const requests = [];
  const server = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const text = Buffer.concat(chunks).toString('utf8');
    const body = text ? JSON.parse(text) : null;
    const item = {
      method: request.method,
      url: request.url,
      headers: request.headers,
      body
    };
    requests.push(item);
    try {
      await handler(request, response, item, requests);
    } catch {
      response.writeHead(500, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: 'stub failure' }));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests
  };
}

function json(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(body));
}

async function invoke(argv, { home, env = {} } = {}) {
  const stdout = sink();
  const stderr = sink();
  const stdin = {
    isTTY: false,
    async *[Symbol.asyncIterator]() {
      return;
    }
  };
  const code = await main(argv, {
    home,
    env: { ...env },
    stdin,
    stdout,
    stderr,
    fetchImpl: globalThis.fetch
  });
  return { code, stdout: stdout.value, stderr: stderr.value };
}

function envelope(stdout) {
  assert.equal(stdout.endsWith('\n'), true);
  assert.equal(stdout.trim().split('\n').length, 1);
  return JSON.parse(stdout);
}

test('login 创建 write PAT、注销临时会话、原子写配置且不输出 token', async (t) => {
  const home = await temporaryHome(t);
  const stub = await startStub(t, (request, response, item) => {
    if (item.method === 'POST' && item.url === '/api/auth/login') {
      response.writeHead(200, {
        'Content-Type': 'application/json',
        'Set-Cookie': 'kb_session=session123; HttpOnly; SameSite=Strict; Path=/'
      });
      response.end(JSON.stringify({ user: { username: 'admin', name: '管理员', role: 'admin' } }));
      return;
    }
    if (item.method === 'POST' && item.url === '/api/tokens') {
      assert.equal(item.headers.cookie, 'kb_session=session123');
      json(response, 201, { name: 'kb-cli', scope: 'write', token: WRITE_TOKEN });
      return;
    }
    if (item.method === 'POST' && item.url === '/api/auth/logout') {
      assert.equal(item.headers.cookie, 'kb_session=session123');
      json(response, 200, { ok: true });
      return;
    }
    json(response, 404, { error: 'not found' });
  });

  const result = await invoke(
    ['login', '--server', stub.url, '--username', 'admin', '--json'],
    { home, env: { KB_PASSWORD: 'admin123' } }
  );
  assert.equal(result.code, 0);
  const output = envelope(result.stdout);
  assert.equal(output.ok, true);
  assert.equal(output.data.user.username, 'admin');
  assert.equal(output.data.stored, true);
  assert.equal(output.data.server, stub.url);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout.includes(WRITE_TOKEN), false);
  assert.equal(result.stderr.includes(WRITE_TOKEN), false);

  const loaded = await readConfig({ home });
  assert.equal(loaded.config.token, WRITE_TOKEN);
  assert.equal(loaded.config.server, stub.url);
  assert.equal((await fs.stat(configPath(home))).mode & 0o777, 0o600);
  assert.equal((await fs.stat(path.dirname(configPath(home)))).mode & 0o777, 0o700);
});

test('登录失败不落盘且 stdout 为空', async (t) => {
  const home = await temporaryHome(t);
  const stub = await startStub(t, (request, response) => {
    json(response, 401, { error: '账号或密码不正确' });
  });
  const result = await invoke(
    ['login', '--server', stub.url, '--username', 'admin', '--json'],
    { home, env: { KB_PASSWORD: 'wrong' } }
  );
  assert.equal(result.code, 2);
  assert.equal(result.stdout, '');
  const parsed = envelope(result.stderr);
  assert.equal(parsed.ok, false);
  assert.equal(parsed.error.code, 'AUTH');
  assert.equal(parsed.error.status, 401);
  await assert.rejects(fs.stat(configPath(home)), (error) => error.code === 'ENOENT');
  assert.equal(result.stderr.includes('wrong'), false);
});

test('whoami 使用配置 token 并返回成功 JSON', async (t) => {
  const home = await temporaryHome(t);
  await writeConfig({ server: 'http://127.0.0.1:1', token: WRITE_TOKEN }, { home });
  const stub = await startStub(t, (request, response, item) => {
    assert.equal(item.headers.authorization, `Bearer ${WRITE_TOKEN}`);
    json(response, 200, { user: { username: 'admin', name: '管理员', role: 'admin' } });
  });
  const result = await invoke(['whoami', '--server', stub.url, '--json'], { home });
  assert.equal(result.code, 0);
  const parsed = envelope(result.stdout);
  assert.equal(parsed.data.user.username, 'admin');
  assert.equal(parsed.data.server, stub.url);
  assert.equal(result.stderr, '');
});

test('token 覆盖优先级：--token > KB_TOKEN > 配置', async (t) => {
  const home = await temporaryHome(t);
  await writeConfig({ server: 'http://127.0.0.1:1', token: WRITE_TOKEN }, { home });
  const seen = [];
  const stub = await startStub(t, (request, response, item) => {
    seen.push(item.headers.authorization);
    json(response, 200, { user: { username: 'admin' } });
  });

  let result = await invoke(['whoami', '--server', stub.url, '--json'], {
    home,
    env: { KB_TOKEN: READ_TOKEN }
  });
  assert.equal(result.code, 0);
  result = await invoke(
    ['whoami', '--server', stub.url, '--token', WRITE_TOKEN, '--json'],
    { home, env: { KB_TOKEN: READ_TOKEN } }
  );
  assert.equal(result.code, 0);
  assert.deepEqual(seen, [`Bearer ${READ_TOKEN}`, `Bearer ${WRITE_TOKEN}`]);
  const loaded = await readConfig({ home });
  assert.equal(loaded.config.token, WRITE_TOKEN);
});

test('搜索 JSON 信封、limit 截断与空白查询本地拒绝', async (t) => {
  const home = await temporaryHome(t);
  await writeConfig({ server: 'http://127.0.0.1:1', token: WRITE_TOKEN }, { home });
  const stub = await startStub(t, (request, response) => {
    json(response, 200, {
      results: [
        { publicId: 'p1', title: '一', spaceName: '空间', excerpt: 'a' },
        { publicId: 'p2', title: '二', spaceName: '空间', excerpt: 'b' }
      ]
    });
  });
  let result = await invoke(
    ['search', '页面', '--limit', '1', '--server', stub.url, '--json'],
    { home }
  );
  assert.equal(result.code, 0);
  assert.equal(envelope(result.stdout).data.results.length, 1);
  assert.equal(result.stderr, '');
  assert.equal(stub.requests.length, 1);

  result = await invoke(['search', '   ', '--server', stub.url, '--json'], { home });
  assert.equal(result.code, 1);
  assert.equal(result.stdout, '');
  assert.equal(envelope(result.stderr).error.code, 'USAGE');
  assert.equal(stub.requests.length, 1);

  for (const limit of ['0', '51', 'abc', '-1']) {
    result = await invoke(
      ['search', 'x', '--limit', limit, '--server', stub.url, '--json'],
      { home }
    );
    assert.equal(result.code, 1);
    assert.equal(envelope(result.stderr).error.code, 'USAGE');
  }
  assert.equal(stub.requests.length, 1);
});

test('page update 只改标题时合并正文、自动读取 revision、保留 icon', async (t) => {
  const home = await temporaryHome(t);
  await writeConfig({ server: 'http://127.0.0.1:1', token: WRITE_TOKEN }, { home });
  let putBody;
  const stub = await startStub(t, (request, response, item) => {
    if (item.method === 'GET') {
      assert.equal(item.url, '/api/pages/by-key/pub?sync=true');
      json(response, 200, {
        page: {
          id: 7,
          publicId: 'pub',
          title: '旧标题',
          icon: '📘',
          content: '<p>keep-body</p>',
          revision: 3
        }
      });
      return;
    }
    if (item.method === 'PUT') {
      putBody = item.body;
      json(response, 200, {
        revision: 4,
        updatedAt: '2026-12-14T10:00:00Z',
        title: '新标题',
        icon: '📘',
        content: '<p>keep-body</p>'
      });
      return;
    }
    json(response, 500, { error: 'unexpected' });
  });

  const result = await invoke(
    ['page', 'update', 'pub', '--title', '新标题', '--server', stub.url, '--json'],
    { home }
  );
  assert.equal(result.code, 0);
  assert.deepEqual(putBody, {
    title: '新标题',
    content: '<p>keep-body</p>',
    revision: 3,
    echoContent: true
  });
  assert.equal(Object.hasOwn(putBody, 'icon'), false);
  const parsed = envelope(result.stdout);
  assert.equal(parsed.data.revision, 4);
  assert.equal(parsed.data.content, '<p>keep-body</p>');
});

test('comment add 去正文空白并发送 parentPublicId', async (t) => {
  const home = await temporaryHome(t);
  await writeConfig({ server: 'http://127.0.0.1:1', token: WRITE_TOKEN }, { home });
  let payload;
  const stub = await startStub(t, (request, response, item) => {
    payload = item.body;
    json(response, 201, { ok: true, publicId: 'reply1' });
  });
  const result = await invoke(
    [
      'comment',
      'add',
      'pub',
      '--body',
      '  CLI reply  ',
      '--reply-to',
      'root1',
      '--server',
      stub.url,
      '--json'
    ],
    { home }
  );
  assert.equal(result.code, 0);
  assert.deepEqual(payload, { body: 'CLI reply', parentPublicId: 'root1' });
  assert.equal(envelope(result.stdout).data.publicId, 'reply1');
});

test('空评论正文本地拒绝且不发请求', async (t) => {
  const home = await temporaryHome(t);
  await writeConfig({ server: 'http://127.0.0.1:1', token: WRITE_TOKEN }, { home });
  const stub = await startStub(t, (request, response) => {
    json(response, 201, { ok: true, publicId: 'never' });
  });
  const result = await invoke(
    ['comment', 'add', 'pub', '--body', '   ', '--server', stub.url, '--json'],
    { home }
  );
  assert.equal(result.code, 1);
  assert.equal(result.stdout, '');
  assert.equal(envelope(result.stderr).error.code, 'USAGE');
  assert.equal(stub.requests.length, 0);
});

test('错误状态映射到固定退出码、stdout 为空、stderr 单个 JSON', async (t) => {
  const home = await temporaryHome(t);
  await writeConfig({ server: 'http://127.0.0.1:1', token: WRITE_TOKEN }, { home });
  const statuses = [
    [400, 7, 'BAD_REQUEST'],
    [401, 2, 'AUTH'],
    [403, 3, 'FORBIDDEN'],
    [404, 4, 'NOT_FOUND'],
    [409, 5, 'CONFLICT'],
    [500, 6, 'NETWORK']
  ];
  for (const [status, code, errorCode] of statuses) {
    const stub = await startStub(t, (request, response) => {
      json(response, status, { error: `stub-${status}` });
    });
    const result = await invoke(['page', 'get', 'missing', '--server', stub.url, '--json'], {
      home
    });
    assert.equal(result.code, code);
    assert.equal(result.stdout, '');
    const parsed = envelope(result.stderr);
    assert.equal(parsed.ok, false);
    assert.equal(parsed.error.code, errorCode);
    assert.equal(parsed.error.status, status);
    assert.equal(parsed.error.message, `stub-${status}`);
  }
});

test('无效 token 覆盖返回 AUTH/401，不泄露输入 token', async (t) => {
  const home = await temporaryHome(t);
  await writeConfig({ server: 'http://127.0.0.1:1', token: WRITE_TOKEN }, { home });
  const stub = await startStub(t, (request, response) => {
    json(response, 200, { results: [] });
  });
  const invalid = 'do-not-print-this-token';
  const result = await invoke(
    ['search', 'x', '--token', invalid, '--server', stub.url, '--json'],
    { home }
  );
  assert.equal(result.code, 2);
  assert.equal(result.stdout, '');
  const parsed = envelope(result.stderr);
  assert.equal(parsed.error.code, 'AUTH');
  assert.equal(parsed.error.status, 401);
  assert.equal(result.stderr.includes(invalid), false);
  assert.equal(stub.requests.length, 0);
});

test('只读 token 的 403 原样映射且不切换到配置写 token', async (t) => {
  const home = await temporaryHome(t);
  await writeConfig({ server: 'http://127.0.0.1:1', token: WRITE_TOKEN }, { home });
  const stub = await startStub(t, (request, response, item) => {
    assert.equal(item.headers.authorization, `Bearer ${READ_TOKEN}`);
    json(response, 403, { error: '只读访问令牌不能修改内容' });
  });
  const result = await invoke(
    [
      'comment',
      'delete',
      'c1',
      '--token',
      READ_TOKEN,
      '--server',
      stub.url,
      '--json'
    ],
    { home }
  );
  assert.equal(result.code, 3);
  const parsed = envelope(result.stderr);
  assert.equal(parsed.error.code, 'FORBIDDEN');
  assert.equal(parsed.error.message, '只读访问令牌不能修改内容');
  assert.equal(stub.requests.length, 1);
});

test('logout 只清本地 token 并明确 revokedOnServer:false', async (t) => {
  const home = await temporaryHome(t);
  await writeConfig({ server: 'http://127.0.0.1:8765', token: WRITE_TOKEN }, { home });
  const result = await invoke(['logout', '--json'], { home });
  assert.equal(result.code, 0);
  const parsed = envelope(result.stdout);
  assert.equal(parsed.data.stored, false);
  assert.equal(parsed.data.revokedOnServer, false);
  const loaded = await readConfig({ home });
  assert.equal(Object.hasOwn(loaded.config, 'token'), false);
  assert.equal((await fs.stat(loaded.path)).mode & 0o777, 0o600);
});

test('断网映射 NETWORK/0，不输出堆栈', async (t) => {
  const home = await temporaryHome(t);
  await writeConfig({ server: 'http://127.0.0.1:1', token: WRITE_TOKEN }, { home });
  const result = await invoke(['whoami', '--server', 'http://127.0.0.1:9', '--json'], {
    home
  });
  assert.equal(result.code, 6);
  assert.equal(result.stdout, '');
  const parsed = envelope(result.stderr);
  assert.equal(parsed.error.code, 'NETWORK');
  assert.equal(parsed.error.status, 0);
  assert.doesNotMatch(result.stderr, /at .*\.js:/);
});

test('httpError 对未列出的状态保留原始 status 并归入 NETWORK', () => {
  const error = httpError(418, '');
  assert.equal(error.code, 'NETWORK');
  assert.equal(error.status, 418);
});

test('帮助路径不读配置、不访问网络', async (t) => {
  const home = await temporaryHome(t);
  const file = configPath(home);
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await fs.writeFile(file, '{broken', { mode: 0o600 });

  let requests = 0;
  const stdout = sink();
  const stderr = sink();
  const code = await main(['--help'], {
    home,
    env: {},
    stdout,
    stderr,
    fetchImpl: async () => {
      requests += 1;
      throw new Error('network should not be called');
    }
  });
  assert.equal(code, 0);
  assert.match(stdout.value, /login/);
  for (const command of ['page get', 'page list', 'page create', 'page update']) {
    assert.match(stdout.value, new RegExp(command.replace(' ', '\\s+')));
  }
  assert.equal(stderr.value, '');
  assert.equal(requests, 0);
});
