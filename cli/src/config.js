import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeServer } from './server.js';
import { usageError } from './errors.js';

const TOKEN_PATTERN = /^[a-f0-9]{64}$/;

export function configPath(home = os.homedir()) {
  return path.join(home, '.kb', 'config.json');
}

function validateToken(token) {
  return typeof token === 'string' && TOKEN_PATTERN.test(token);
}

function validateConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw usageError('本地配置文件格式无效');
  }
  if (value.token !== undefined && !validateToken(value.token)) {
    throw usageError('本地配置中的 token 无效');
  }
  if (value.server !== undefined) {
    if (typeof value.server !== 'string') throw usageError('本地配置中的服务地址无效');
    value.server = normalizeServer(value.server).server;
  }
  return value;
}

export async function readConfig({ home = os.homedir(), tighten = true } = {}) {
  const file = configPath(home);
  let stat;
  try {
    stat = await fs.stat(file);
  } catch (error) {
    if (error?.code === 'ENOENT') return { path: file, exists: false, config: {} };
    throw usageError('无法读取本地配置文件');
  }
  if (!stat.isFile()) throw usageError('本地配置路径不是普通文件');

  if ((stat.mode & 0o777) !== 0o600) {
    if (!tighten) throw usageError('本地配置文件权限过宽，且无法自动修复');
    try {
      await fs.chmod(file, 0o600);
    } catch {
      throw usageError('本地配置文件权限过宽，且无法自动收紧为 0600');
    }
  }

  let text;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch {
    throw usageError('无法读取本地配置文件');
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw usageError('本地配置文件不是有效 JSON');
  }

  return { path: file, exists: true, config: validateConfig(parsed) };
}

export async function writeConfig(config, { home = os.homedir() } = {}) {
  const file = configPath(home);
  const directory = path.dirname(file);
  const clean = validateConfig({ ...config });

  try {
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    await fs.chmod(directory, 0o700);
  } catch {
    throw usageError('无法创建或保护 ~/.kb 配置目录');
  }

  const temporary = path.join(
    directory,
    `.config.${process.pid}.${crypto.randomBytes(8).toString('hex')}.tmp`
  );
  let handle;
  try {
    handle = await fs.open(temporary, 'wx', 0o600);
    await handle.writeFile(`${JSON.stringify(clean, null, 2)}\n`, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await fs.rename(temporary, file);
    await fs.chmod(file, 0o600);
  } catch (error) {
    if (handle) {
      try {
        await handle.close();
      } catch {
        // Best-effort cleanup only.
      }
    }
    try {
      await fs.unlink(temporary);
    } catch {
      // The temporary file may not have been created.
    }
    if (error?.code === 'USAGE' || error?.code === 'EACCES' || error?.code === 'EPERM') {
      throw usageError('无法安全写入本地配置文件');
    }
    throw usageError('无法安全写入本地配置文件');
  }

  return file;
}

export async function clearStoredToken({ home = os.homedir() } = {}) {
  const current = await readConfig({ home });
  const next = { ...current.config };
  delete next.token;
  if (!current.exists) return { ...current, removed: false };
  if (Object.keys(next).length === 0) {
    try {
      await fs.unlink(current.path);
    } catch {
      throw usageError('无法删除本地配置文件');
    }
    return { path: current.path, exists: false, config: {}, removed: true };
  }
  await writeConfig(next, { home });
  return { path: current.path, exists: true, config: next, removed: true };
}

export function isValidToken(token) {
  return validateToken(token);
}
