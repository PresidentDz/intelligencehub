import fs from 'node:fs/promises';
import { networkError, usageError } from '../errors.js';
import { emitSuccess } from '../output.js';
import { requirePositional } from '../runtime.js';
import { authenticated } from './common.js';

async function readContentFile(context) {
  if (!Object.hasOwn(context.options, 'content-file')) return undefined;
  const file = context.options['content-file'];
  if (!file) throw usageError('--content-file 不能为空');
  if (Object.hasOwn(context.options, 'content')) {
    throw usageError('--content 与 --content-file 不能同时使用');
  }
  try {
    return await fs.readFile(file, 'utf8');
  } catch {
    throw usageError(`无法读取 --content-file 文件：${file}`);
  }
}

function parseRevision(raw) {
  if (!/^\d+$/.test(raw)) throw usageError('--revision 必须是非负整数');
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) throw usageError('--revision 超出允许范围');
  return value;
}

function pageLocator(page) {
  return page?.publicId || page?.id;
}

export async function pageGet(context) {
  const pageKey = requirePositional(context.positionals, 0, 'pageKey');
  const { runtime, client } = await authenticated(context);
  context.runtime = runtime;
  context.client = client;
  const result = await client.request(
    'GET',
    `/pages/by-key/${encodeURIComponent(pageKey)}?sync=true`
  );
  const data = { page: result.data?.page };
  const page = data.page || {};
  const header = [
    page.publicId || pageKey,
    page.title ?? '',
    page.spaceName ?? '',
    `revision=${page.revision ?? ''}`,
    `updatedAt=${page.updatedAt ?? ''}`
  ].join('\t');
  emitSuccess(context, data, `${header}\n\n${page.content ?? ''}`);
}

export async function pageList(context) {
  const space = context.options.space;
  if (!space) throw usageError('缺少 --space');
  const { runtime, client } = await authenticated(context);
  context.runtime = runtime;
  context.client = client;
  const result = await client.request(
    'GET',
    `/spaces/${encodeURIComponent(space)}/pages`
  );
  const pages = Array.isArray(result.data?.pages) ? result.data.pages : [];
  const text = pages.length
    ? pages
        .map((page) =>
          [page.publicId, page.parentId, page.title, page.position]
            .map((value) => (value === undefined || value === null ? '' : String(value)))
            .join('\t')
        )
        .join('\n')
    : '空间内没有页面';
  emitSuccess(context, { pages }, text);
}

export async function pageCreate(context) {
  const space = context.options.space;
  if (!space) throw usageError('缺少 --space');
  const title = context.options.title;
  if (title === undefined || title.trim() === '') throw usageError('--title 不能为空');
  const contentFromFile = await readContentFile(context);
  const content = contentFromFile ?? context.options.content ?? '';

  const { runtime, client } = await authenticated(context);
  context.runtime = runtime;
  context.client = client;

  let parentId;
  if (context.options.parent !== undefined) {
    const parentKey = context.options.parent;
    if (!parentKey) throw usageError('--parent 不能为空');
    const parent = await client.request(
      'GET',
      `/pages/by-key/${encodeURIComponent(parentKey)}?sync=true`
    );
    parentId = parent.data?.page?.id;
    if (!Number.isInteger(parentId)) throw networkError('父页面响应缺少数字 id');
  }

  const body = { title, content };
  if (parentId !== undefined) body.parentId = parentId;
  const result = await client.request(
    'POST',
    `/spaces/${encodeURIComponent(space)}/pages`,
    { body }
  );
  const data = result.data;
  emitSuccess(context, data, `已创建页面 ${pageLocator(data)}`);
}

export async function pageUpdate(context) {
  const pageKey = requirePositional(context.positionals, 0, 'pageKey');
  const hasTitle = Object.hasOwn(context.options, 'title');
  const hasContent = Object.hasOwn(context.options, 'content');
  const hasContentFile = Object.hasOwn(context.options, 'content-file');
  if (!hasTitle && !hasContent && !hasContentFile) {
    throw usageError('至少提供 --title、--content 或 --content-file 之一');
  }
  const contentFromFile = await readContentFile(context);
  const explicitRevision = Object.hasOwn(context.options, 'revision')
    ? parseRevision(context.options.revision)
    : undefined;

  const { runtime, client } = await authenticated(context);
  context.runtime = runtime;
  context.client = client;

  const current = await client.request(
    'GET',
    `/pages/by-key/${encodeURIComponent(pageKey)}?sync=true`
  );
  const page = current.data?.page;
  if (!page || !Number.isInteger(page.id)) throw networkError('页面响应缺少数字 id');
  if (!Number.isInteger(page.revision)) throw networkError('页面响应缺少 revision');

  const title = hasTitle ? context.options.title : page.title;
  const content = hasContent
    ? context.options.content
    : hasContentFile
      ? contentFromFile
      : page.content;
  const revision = explicitRevision ?? page.revision;
  const body = {
    title,
    content: content ?? '',
    revision,
    echoContent: true
  };
  const result = await client.request('PUT', `/pages/${encodeURIComponent(page.id)}`, { body });
  const data = result.data;
  emitSuccess(
    context,
    data,
    `已更新页面 ${page.publicId || pageKey}，revision=${data?.revision ?? ''}`
  );
}
