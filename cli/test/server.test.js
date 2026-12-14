import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeServer } from '../src/server.js';

test('服务地址规范化到同一 API 根', () => {
  for (const raw of [
    'http://localhost:8765',
    'http://localhost:8765/',
    'http://localhost:8765/api',
    'http://localhost:8765/api/'
  ]) {
    assert.deepEqual(normalizeServer(raw), {
      server: 'http://localhost:8765',
      apiBase: 'http://localhost:8765/api'
    });
  }
});

test('保留部署前缀且不产生 /api/api', () => {
  assert.deepEqual(normalizeServer('https://example.test/kb/api/'), {
    server: 'https://example.test/kb',
    apiBase: 'https://example.test/kb/api'
  });
  assert.deepEqual(normalizeServer('https://example.test/kb'), {
    server: 'https://example.test/kb',
    apiBase: 'https://example.test/kb/api'
  });
});

test('拒绝缺协议、非 HTTP、凭据、查询参数和空地址', () => {
  for (const raw of [
    '',
    'localhost:8765',
    'ftp://localhost:8765',
    'http://user:pass@localhost:8765',
    'http://localhost:8765/?x=1'
  ]) {
    assert.throws(() => normalizeServer(raw), (error) => error.code === 'USAGE');
  }
});
