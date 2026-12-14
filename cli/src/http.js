import { CliError, httpError, networkError } from './errors.js';

function serverMessage(value) {
  if (value && typeof value === 'object' && typeof value.error === 'string' && value.error.trim()) {
    return value.error.trim();
  }
  return '';
}

export class ApiClient {
  constructor({ apiBase, token = null, fetchImpl = globalThis.fetch, timeoutMs = 30_000 }) {
    if (typeof fetchImpl !== 'function') throw new TypeError('fetch implementation is required');
    this.apiBase = apiBase;
    this.token = token;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
  }

  async request(method, route, { body, cookie, auth = true, headers = {} } = {}) {
    const requestHeaders = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...headers
    };
    if (auth && this.token) requestHeaders.Authorization = `Bearer ${this.token}`;
    if (cookie) requestHeaders.Cookie = cookie;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response;
    let text;
    try {
      response = await this.fetchImpl(`${this.apiBase}${route}`, {
        method,
        headers: requestHeaders,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
        redirect: 'manual'
      });
      text = await response.text();
    } catch (error) {
      if (error instanceof CliError) throw error;
      if (error?.name === 'AbortError') throw networkError('请求超时（30 秒）');
      throw networkError('无法连接知识库服务');
    } finally {
      clearTimeout(timer);
    }

    let data = null;
    if (text && text.trim()) {
      try {
        data = JSON.parse(text);
      } catch {
        if (response.ok) throw networkError('服务返回了无法解析的响应', response.status);
        throw networkError('服务返回了无法解析的错误响应', response.status);
      }
    }

    if (!response.ok) {
      throw httpError(response.status, serverMessage(data));
    }

    return {
      data,
      status: response.status,
      headers: response.headers
    };
  }
}

export function getSetCookie(headers) {
  if (!headers) return [];
  if (typeof headers.getSetCookie === 'function') return headers.getSetCookie();
  const combined = headers.get('set-cookie');
  return combined ? [combined] : [];
}

export function cookieValue(headers, name) {
  for (const header of getSetCookie(headers)) {
    for (const part of String(header).split(/,(?=[^;,]+=)/)) {
      const pair = part.split(';', 1)[0].trim();
      const equal = pair.indexOf('=');
      if (equal < 0) continue;
      if (pair.slice(0, equal) === name) return pair.slice(equal + 1);
    }
  }
  return null;
}
