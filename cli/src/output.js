export function writeLine(stream, text = '') {
  stream.write(`${text}\n`);
}

export function emitSuccess(context, data, text) {
  if (context.json) {
    context.stdout.write(`${JSON.stringify({ ok: true, data })}\n`);
  } else {
    context.stdout.write(`${text === undefined ? '' : String(text)}\n`);
  }
}

export function emitError(context, error) {
  if (context.json) {
    const envelope = error.envelope || {
      ok: false,
      error: {
        code: error.code || 'NETWORK',
        message: error.message || '服务调用失败',
        status: error.status || 0
      }
    };
    context.stderr.write(`${JSON.stringify(envelope)}\n`);
  } else {
    const prefix = error.code === 'USAGE' ? 'USAGE: ' : '';
    context.stderr.write(`${prefix}${error.message || '命令执行失败'}\n`);
  }
}
