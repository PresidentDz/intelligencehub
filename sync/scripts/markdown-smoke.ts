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
console.log('markdown smoke test ok')
