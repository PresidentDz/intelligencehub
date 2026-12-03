import { docToHtml, htmlToDoc, pageToMarkdown, parseMarkdown } from '../src/markdown'

const source = '# 测试标题\n\n正文 **加粗**，以及一个列表：\n\n- 第一项\n- 第二项\n'
const parsed = parseMarkdown(source)
const html = docToHtml(parsed.doc)
const roundTrip = pageToMarkdown(parsed.title ?? '测试标题', htmlToDoc(html))
console.log(JSON.stringify({ title: parsed.title, html, roundTrip }, null, 2))
if (!parsed.title || !html.includes('<strong>') || !roundTrip.includes('**加粗**')) {
  console.error('markdown smoke test failed')
  process.exit(1)
}

// @mentions must survive export -> import, otherwise a local edit through the sync client
// rewrites the page and silently drops the person the mention pointed at.
const mentionSource = '# 提及\n\n请 <span data-mention-id="2" data-mention-name="林编辑">@林编辑</span> 查看\n'
const mentionMarkdown = pageToMarkdown('提及', parseMarkdown(mentionSource).doc)
const mentionDoc = parseMarkdown(mentionMarkdown).doc
console.log(JSON.stringify({ mentionMarkdown, mentionDoc }, null, 2))
const mentionJson = JSON.stringify(mentionDoc)
if (!mentionMarkdown.includes('data-mention-id="2"') || !mentionJson.includes('"type":"mention"') || !mentionJson.includes('"id":2')) {
  console.error('mention round-trip failed')
  process.exit(1)
}
console.log('markdown smoke test ok')
