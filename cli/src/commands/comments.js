import { usageError } from '../errors.js';
import { emitSuccess } from '../output.js';
import { requirePositional } from '../runtime.js';
import { authenticated } from './common.js';

export async function commentList(context) {
  const pageKey = requirePositional(context.positionals, 0, 'pageKey');
  const { runtime, client } = await authenticated(context);
  context.runtime = runtime;
  context.client = client;
  const result = await client.request(
    'GET',
    `/pages/${encodeURIComponent(pageKey)}/comments`
  );
  const data = result.data || { comments: [] };
  const lines = [];
  const visit = (comment, depth) => {
    const indent = '  '.repeat(depth);
    const author =
      typeof comment.author === 'string'
        ? comment.author
        : comment.author?.name || comment.author?.username || '';
    lines.push(
      `${indent}[${comment.publicId || comment.id}] ${author} ${comment.createdAt || ''}`
    );
    lines.push(`${indent}${comment.body || ''}`);
    if (Array.isArray(comment.replies)) {
      for (const reply of comment.replies) visit(reply, depth + 1);
    }
  };
  for (const comment of Array.isArray(data.comments) ? data.comments : []) visit(comment, 0);
  emitSuccess(context, data, lines.length ? lines.join('\n') : '暂无评论');
}

export async function commentAdd(context) {
  const pageKey = requirePositional(context.positionals, 0, 'pageKey');
  const rawBody = context.options.body;
  if (rawBody === undefined) throw usageError('缺少 --body');
  const body = rawBody.trim();
  if (!body) throw usageError('评论正文不能为空');
  const replyTo = Object.hasOwn(context.options, 'reply-to')
    ? context.options['reply-to']
    : undefined;
  if (replyTo !== undefined && !replyTo) throw usageError('--reply-to 不能为空');

  const { runtime, client } = await authenticated(context);
  context.runtime = runtime;
  context.client = client;
  const payload = { body };
  if (replyTo !== undefined) payload.parentPublicId = replyTo;
  const result = await client.request(
    'POST',
    `/pages/${encodeURIComponent(pageKey)}/comments`,
    { body: payload }
  );
  const data = result.data;
  emitSuccess(context, data, `已创建评论 ${data?.publicId || ''}`.trim());
}

export async function commentDelete(context) {
  const commentKey = requirePositional(context.positionals, 0, 'commentKey');
  const { runtime, client } = await authenticated(context);
  context.runtime = runtime;
  context.client = client;
  const result = await client.request(
    'DELETE',
    `/comments/${encodeURIComponent(commentKey)}`
  );
  emitSuccess(context, result.data, `已删除评论 ${commentKey}`);
}
