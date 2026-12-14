import os from 'node:os';
import { readConfig, configPath, isValidToken } from './config.js';
import { DEFAULT_SERVER, normalizeServer } from './server.js';
import { authError, usageError } from './errors.js';

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

export async function resolveServer({ options, env, home = os.homedir(), read = true }) {
  const flagged = nonEmpty(options.server);
  const fromEnvironment = nonEmpty(env.KB_SERVER);
  let configData;
  let source = 'flag';
  let raw = flagged;
  if (!raw) {
    raw = fromEnvironment;
    source = 'environment';
  }
  if (!raw) {
    source = 'config';
    configData = await readConfig({ home });
    raw = configData.config.server;
  }
  if (!raw) {
    raw = DEFAULT_SERVER;
    source = 'default';
  }
  const normalized = normalizeServer(raw);
  return {
    ...normalized,
    source,
    config: configData?.config || null,
    configExists: configData?.exists || false
  };
}

export async function resolveRuntime({ options, env, home = os.homedir(), needToken = true }) {
  const flaggedServer = nonEmpty(options.server);
  const environmentServer = nonEmpty(env.KB_SERVER);
  const flaggedToken = nonEmpty(options.token);
  const environmentToken = nonEmpty(env.KB_TOKEN);

  let configData;
  const needConfig = !(flaggedServer || environmentServer) || (needToken && !(flaggedToken || environmentToken));
  if (needConfig) configData = await readConfig({ home });

  const rawServer = flaggedServer ?? environmentServer ?? configData?.config.server ?? DEFAULT_SERVER;
  const normalized = normalizeServer(rawServer);

  let token = flaggedToken ?? environmentToken ?? configData?.config.token ?? null;
  if (needToken) {
    if (!token) {
      throw authError('未找到访问令牌，请先运行 kb login，或设置 KB_TOKEN', 401);
    }
    if (!isValidToken(token)) {
      throw authError('访问令牌格式无效', 401);
    }
  }

  return {
    server: normalized.server,
    apiBase: normalized.apiBase,
    token,
    config: configData?.config || {},
    configPath: configPath(home)
  };
}

export function requirePositional(positionals, index, label) {
  const value = positionals[index];
  if (typeof value !== 'string' || value === '') {
    throw usageError(`缺少 ${label}`);
  }
  return value;
}
