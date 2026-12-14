import { usageError } from '../errors.js';
import { emitSuccess } from '../output.js';
import { requirePositional } from '../runtime.js';
import { authenticated } from './common.js';

function parseLimit(raw) {
  if (raw === undefined) return 20;
  if (!/^\d+$/.test(raw)) throw usageError('--limit 必须是 1..50 的十进制整数');
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1 || value > 50) {
    throw usageError('--limit 必须在 1..50 之间');
  }
  return value;
}

export async function search(context) {
  const query = requirePositional(context.positionals, 0, '搜索词');
  if (query.trim() === '') throw usageError('搜索词不能为空');
  const limit = parseLimit(context.options.limit);
  const { runtime, client } = await authenticated(context);
  context.runtime = runtime;
  context.client = client;

  const result = await client.request('GET', `/search?q=${encodeURIComponent(query)}`);
  const results = Array.isArray(result.data?.results) ? result.data.results.slice(0, limit) : [];
  const data = { results };
  const text = results.length
    ? results
        .map((item) =>
          [item.publicId, item.title, item.spaceName, item.excerpt]
            .map((value) => (value === undefined || value === null ? '' : String(value)))
            .join('\t')
        )
        .join('\n')
    : '未找到匹配页面';
  emitSuccess(context, data, text);
}
