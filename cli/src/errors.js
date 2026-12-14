export const EXIT_CODES = Object.freeze({
  USAGE: 1,
  AUTH: 2,
  FORBIDDEN: 3,
  NOT_FOUND: 4,
  CONFLICT: 5,
  NETWORK: 6,
  BAD_REQUEST: 7
});

const DEFAULT_MESSAGES = Object.freeze({
  USAGE: '参数或本地配置有误',
  AUTH: '认证失败，请检查访问令牌或重新登录',
  FORBIDDEN: '没有权限执行该操作',
  NOT_FOUND: '请求的资源不存在',
  CONFLICT: '资源已被其他人修改，请刷新后重试',
  NETWORK: '无法连接知识库服务或服务响应异常',
  BAD_REQUEST: '服务端拒绝了请求参数'
});

export class CliError extends Error {
  constructor(code, message, status = 0) {
    super(message || DEFAULT_MESSAGES[code] || DEFAULT_MESSAGES.USAGE);
    this.name = 'CliError';
    this.code = EXIT_CODES[code] ? code : 'NETWORK';
    this.status = Number.isInteger(status) ? status : 0;
  }
}

export function usageError(message) {
  return new CliError('USAGE', message, 0);
}

export function authError(message = DEFAULT_MESSAGES.AUTH, status = 401) {
  return new CliError('AUTH', message, status);
}

export function networkError(message = DEFAULT_MESSAGES.NETWORK, status = 0) {
  return new CliError('NETWORK', message, status);
}

export function httpError(status, serverMessage) {
  let code;
  if (status === 400) code = 'BAD_REQUEST';
  else if (status === 401) code = 'AUTH';
  else if (status === 403) code = 'FORBIDDEN';
  else if (status === 404) code = 'NOT_FOUND';
  else if (status === 409) code = 'CONFLICT';
  else code = 'NETWORK';
  return new CliError(code, serverMessage || DEFAULT_MESSAGES[code], status);
}

export function errorEnvelope(error) {
  const normalized = error instanceof CliError ? error : networkError();
  return {
    ok: false,
    error: {
      code: normalized.code,
      message: normalized.message,
      status: normalized.status
    }
  };
}

export function exitCodeOf(error) {
  return error instanceof CliError ? EXIT_CODES[error.code] : EXIT_CODES.NETWORK;
}
