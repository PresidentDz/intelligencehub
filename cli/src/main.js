import os from 'node:os';
import process from 'node:process';
import { parseInvocation, isJsonRequested } from './args.js';
import { errorEnvelope, exitCodeOf } from './errors.js';
import { helpTextFor, invocationHelp, ROOT } from './help.js';
import { emitError } from './output.js';
import { login, whoami, logout } from './commands/auth.js';
import { search } from './commands/search.js';
import { pageGet, pageList, pageCreate, pageUpdate } from './commands/pages.js';
import { commentList, commentAdd, commentDelete } from './commands/comments.js';

const HANDLERS = Object.freeze({
  login,
  whoami,
  logout,
  search,
  'page.get': pageGet,
  'page.list': pageList,
  'page.create': pageCreate,
  'page.update': pageUpdate,
  'comment.list': commentList,
  'comment.add': commentAdd,
  'comment.delete': commentDelete
});

function contextFor(argv, overrides = {}) {
  return {
    argv,
    options: {},
    positionals: [],
    json: isJsonRequested(argv),
    env: overrides.env || process.env,
    stdin: overrides.stdin || process.stdin,
    stdout: overrides.stdout || process.stdout,
    stderr: overrides.stderr || process.stderr,
    home: overrides.home || os.homedir(),
    fetchImpl: overrides.fetchImpl || globalThis.fetch,
    runtime: null,
    client: null
  };
}

export async function main(argv, overrides = {}) {
  const context = contextFor(argv, overrides);
  let parsed;
  try {
    parsed = parseInvocation(argv);
  } catch (error) {
    emitError(context, error);
    return exitCodeOf(error);
  }

  context.options = parsed.options;
  context.positionals = parsed.positionals;
  context.json = parsed.json;

  if (parsed.help) {
    try {
      context.stdout.write(invocationHelp(parsed));
      return 0;
    } catch (error) {
      emitError(context, error);
      return exitCodeOf(error);
    }
  }

  if (parsed.command === 'help') {
    try {
      context.stdout.write(helpTextFor(parsed.positionals));
      return 0;
    } catch (error) {
      emitError(context, error);
      return exitCodeOf(error);
    }
  }

  if (!parsed.command) {
    context.stdout.write(ROOT);
    return 0;
  }

  const handler = HANDLERS[parsed.command];
  if (!handler) {
    const error = new Error('未知命令');
    error.code = 'USAGE';
    emitError(context, error);
    return exitCodeOf(error);
  }

  try {
    await handler(context);
    return 0;
  } catch (error) {
    emitError(context, error instanceof Error ? error : errorEnvelope(error));
    return exitCodeOf(error);
  }
}
