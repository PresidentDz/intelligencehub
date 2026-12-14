import test from 'node:test';
import assert from 'node:assert/strict';
import { parseInvocation, isJsonRequested } from '../src/args.js';

test('全局选项可放在子命令前后', () => {
  assert.deepEqual(parseInvocation(['--server', 'http://localhost:8765', 'search', 'x', '--json']), {
    command: 'search',
    commandWords: ['search'],
    options: { server: 'http://localhost:8765', json: true },
    positionals: ['x'],
    json: true,
    help: false
  });

  const parsed = parseInvocation([
    'page',
    'create',
    '--title',
    '标题',
    '--token',
    'a'.repeat(64),
    '--space',
    '4'
  ]);
  assert.equal(parsed.command, 'page.create');
  assert.equal(parsed.options.title, '标题');
  assert.equal(parsed.options.space, '4');
  assert.equal(parsed.options.token, 'a'.repeat(64));
});

test('支持 --option=value 与短帮助选项', () => {
  const parsed = parseInvocation(['page', 'list', '--space=4', '--server=http://example.test/api', '-h']);
  assert.equal(parsed.command, 'page.list');
  assert.equal(parsed.help, true);
  assert.equal(parsed.options.space, '4');
  assert.equal(parsed.options.server, 'http://example.test/api');
});

test('帮助命令保留目标参数', () => {
  const parsed = parseInvocation(['help', 'page', 'get']);
  assert.equal(parsed.command, 'help');
  assert.deepEqual(parsed.positionals, ['page', 'get']);
});

test('page 与 comment 缺少子命令时报用法错误', () => {
  assert.throws(() => parseInvocation(['page']), (error) => error.code === 'USAGE');
  assert.throws(() => parseInvocation(['comment']), (error) => error.code === 'USAGE');
});

test('未知命令与未知选项报用法错误', () => {
  assert.throws(() => parseInvocation(['unknown']), (error) => error.code === 'USAGE');
  assert.throws(
    () => parseInvocation(['search', 'x', '--unknown', 'value']),
    (error) => error.code === 'USAGE'
  );
});

test('重复选项、缺少选项值、选项值非法', () => {
  assert.throws(
    () => parseInvocation(['search', 'x', '--limit', '1', '--limit', '2']),
    (error) => error.code === 'USAGE'
  );
  assert.throws(
    () => parseInvocation(['search', 'x', '--json=yes']),
    (error) => error.code === 'USAGE'
  );
  assert.throws(
    () => parseInvocation(['page', 'list', '--space']),
    (error) => error.code === 'USAGE'
  );
});

test('--json 预扫描用于解析失败时的错误输出', () => {
  assert.equal(isJsonRequested(['search', 'x', '--json']), true);
  assert.equal(isJsonRequested(['search', 'x']), false);
});
