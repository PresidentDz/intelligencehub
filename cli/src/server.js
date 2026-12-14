import { usageError } from './errors.js';

export const DEFAULT_SERVER = 'http://localhost:8765';

export function normalizeServer(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    throw usageError('服务地址不能为空');
  }
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    throw usageError('服务地址必须是带 http:// 或 https:// 的完整 URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw usageError('服务地址只支持 http:// 或 https://');
  }
  if (url.username || url.password) {
    throw usageError('服务地址不能包含账号或密码');
  }
  if (url.search || url.hash) {
    throw usageError('服务地址不能包含查询参数或片段');
  }

  let pathname = url.pathname.replace(/\/+$/, '');
  if (pathname.endsWith('/api')) pathname = pathname.slice(0, -4);
  pathname = pathname.replace(/\/+$/, '');

  const server = `${url.origin}${pathname}`;
  return {
    server,
    apiBase: `${server}/api`
  };
}
