import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  clearStoredToken,
  configPath,
  readConfig,
  writeConfig
} from '../src/config.js';

const TOKEN = 'a'.repeat(64);

async function temporaryHome(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'kb-cli-config-'));
  t.after(() => fs.rm(home, { recursive: true, force: true }));
  return home;
}

test('配置目录 0700、文件 0600，并采用原子替换', async (t) => {
  const home = await temporaryHome(t);
  const file = await writeConfig(
    { server: 'http://localhost:8765', token: TOKEN },
    { home }
  );
  assert.equal(file, configPath(home));
  const directoryMode = (await fs.stat(path.dirname(file))).mode & 0o777;
  const fileMode = (await fs.stat(file)).mode & 0o777;
  assert.equal(directoryMode, 0o700);
  assert.equal(fileMode, 0o600);

  const entries = await fs.readdir(path.dirname(file));
  assert.deepEqual(entries, ['config.json']);
  const loaded = await readConfig({ home });
  assert.equal(loaded.config.token, TOKEN);
  assert.equal(loaded.config.server, 'http://localhost:8765');
});

test('读取权限过宽的配置时自动收紧到 0600', async (t) => {
  const home = await temporaryHome(t);
  const file = configPath(home);
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await fs.writeFile(
    file,
    JSON.stringify({ server: 'http://localhost:8765', token: TOKEN }),
    { mode: 0o644 }
  );
  await fs.chmod(file, 0o644);
  const loaded = await readConfig({ home });
  assert.equal(loaded.config.token, TOKEN);
  assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
});

test('损坏配置与非法 token 给出不泄露内容的 USAGE 错误', async (t) => {
  const home = await temporaryHome(t);
  const file = configPath(home);
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  await fs.writeFile(file, '{not-json', { mode: 0o600 });
  await assert.rejects(readConfig({ home }), (error) => {
    assert.equal(error.code, 'USAGE');
    assert.doesNotMatch(error.message, /not-json/);
    return true;
  });
  await fs.writeFile(file, JSON.stringify({ token: 'bad' }), { mode: 0o600 });
  await assert.rejects(readConfig({ home }), (error) => error.code === 'USAGE');
});

test('logout 清除 token、保留 server 和 0600', async (t) => {
  const home = await temporaryHome(t);
  await writeConfig({ server: 'http://localhost:8765', token: TOKEN }, { home });
  await clearStoredToken({ home });
  const loaded = await readConfig({ home });
  assert.equal(loaded.exists, true);
  assert.equal(loaded.config.server, 'http://localhost:8765');
  assert.equal(Object.hasOwn(loaded.config, 'token'), false);
  assert.equal((await fs.stat(loaded.path)).mode & 0o777, 0o600);
});
