/**
 * Browser-side fixture for src/test/table-export-check.mjs. The checker copies this file to
 * web/src/__tableExportCheck.ts for the duration of the run and serves it through Vite, so
 * the real schema, CSS and PDF / Word / Markdown exporters run in Chrome.
 */
import './styles/base.css'
import './styles/editor.css'
import { pdfFromHtml, preparePdfTables } from './transfer/pdf'
import { docxFromHtml } from './transfer/docx'
import { docToHtml, htmlToDoc, pageToMarkdown } from './transfer/markdown'

// Serial column 48px + four data columns 150/100/100/100 (498px). Like the QA fixtures,
// every cell carries the full comma separated column list (Tiptap also accepts per-cell lists).
const COLWIDTHS = [48, 150, 100, 100, 100]
const COLWIDTH_ATTR = COLWIDTHS.join(',')
const cell = (text: string, _index: number, attrs = '') =>
  `<td colwidth="${COLWIDTH_ATTR}"${attrs}><p>${text}</p></td>`
const headerCell = (text: string, _index: number, attrs = '') =>
  `<th colwidth="${COLWIDTH_ATTR}"${attrs}><p>${text}</p></th>`

/** 17 rows × 5 columns: header row, sticky first row, 2 colored cells, merge, serial, row height. */
function buildHtml(): string {
  const rows: string[] = []
  rows.push(
    `<tr data-sticky-row="true" height="56">`
    + headerCell('', 0)
    + headerCell('名称', 1, ' data-bg-color="#fff2cc" data-text-align="center" data-valign="middle"')
    + headerCell('数量', 2)
    + headerCell('备注', 3)
    + headerCell('状态', 4)
    + `</tr>`,
  )
  rows.push(
    `<tr>`
    + cell('', 0)
    + `<td colspan="2" rowspan="2" colwidth="${COLWIDTH_ATTR}" data-bg-color="#fde2e2" data-text-align="center" data-valign="middle"><p>合并格</p></td>`
    + cell('c1', 3)
    + cell('d1', 4)
    + `</tr>`,
  )
  rows.push(`<tr>` + cell('', 0) + cell('c2', 3) + cell('d2', 4) + `</tr>`)
  for (let row = 3; row <= 16; row++) {
    const height = row === 3 ? ' height="80"' : ''
    const first = row === 16 ? '最后一行文本' : `行${row}`
    rows.push(
      `<tr${height}>`
      + cell('', 0)
      + cell(first, 1)
      + cell(`数量${row}`, 2)
      + cell(`备注${row}`, 3)
      + cell(`状态${row}`, 4)
      + `</tr>`,
    )
  }
  return `<p>前文</p><div class="tableWrapper"><table data-serial="true" data-sticky-header="both">`
    + `<thead>${rows[0]}</thead><tbody>${rows.slice(1).join('')}</tbody></table></div><p>后文</p>`
}

async function b64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer())
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

async function run() {
  const result: Record<string, any> = {}
  const html = buildHtml()
  result.inputHasWrapper = html.includes('class="tableWrapper"')

  // Schema parse / render of legacy + invalid attributes (AC-02/03/07/08).
  const legacy = '<table data-serial="true" data-sticky-header="both"><thead><tr data-sticky-row="true" height="64">'
    + '<th colspan="2" colwidth="150,100" data-sticky-column="true" data-bg-color="#fff2cc" data-text-align="center" data-valign="middle">H</th>'
    + '</tr></thead><tbody><tr><td data-sticky-column="true" data-bg-color="#d9ead3" data-text-align="right" data-valign="bottom"><p>A</p></td>'
    + '<td data-bg-color="javascript:alert(1)" data-text-align="evil" data-valign="center" style="color:red"><p>B</p></td></tr></tbody></table>'
  const legacyDoc = htmlToDoc(legacy)
  result.legacyHtml = docToHtml(legacyDoc)
  const serialDoc = htmlToDoc(html)
  result.roundTripHtml = docToHtml(serialDoc)
  const roundTripProbe = document.createElement('template')
  roundTripProbe.innerHTML = result.roundTripHtml
  const roundTripTable = roundTripProbe.content.querySelector('table')
  result.storageSerialEmpty = !!roundTripTable && Array.from(roundTripTable.rows).every((row) => {
    const first = row.children[0] as HTMLElement | undefined
    return !!first && (first.textContent ?? '').trim() === ''
  })

  // Computed styles driven by data attributes only (no inline style in storage).
  const probe = document.createElement('div')
  probe.className = 'doc-body'
  probe.style.cssText = 'position:absolute;left:-9999px;top:0;width:700px'
  probe.innerHTML = '<table><tbody><tr data-sticky-row="true">'
    + '<td id="c-feishu" data-bg-color="#fde2e2" data-text-align="center" data-valign="middle">x</td>'
    + '<td id="c-legacy" data-bg-color="#fff2cc">y</td>'
    + '</tr><tr><td id="c-rgba" data-bg-color="rgba(239,240,241,.6)" data-text-align="right" data-valign="bottom">z</td></tr></tbody></table>'
  document.body.appendChild(probe)
  const styleOf = (id: string) => {
    const cs = getComputedStyle(document.getElementById(id)!)
    return { backgroundColor: cs.backgroundColor, textAlign: cs.textAlign, verticalAlign: cs.verticalAlign }
  }
  result.css = { feishu: styleOf('c-feishu'), legacy: styleOf('c-legacy'), rgba: styleOf('c-rgba') }
  probe.remove()

  // PDF DOM preparation on a copy of the stored HTML (AC-04).
  const prep = document.createElement('div')
  prep.className = 'doc-body'
  prep.style.cssText = 'position:absolute;left:-9999px;top:0;width:698px'
  prep.innerHTML = `<h1>测试</h1>${html}`
  document.body.appendChild(prep)
  preparePdfTables(prep)
  const wrapper = prep.querySelector('.tableWrapper') as HTMLElement
  const table = prep.querySelector('table') as HTMLTableElement
  const wrapperStyle = getComputedStyle(wrapper)
  result.pdfPrepare = {
    wrapperMaxHeight: wrapperStyle.maxHeight,
    wrapperOverflow: wrapperStyle.overflow,
    wrapperHeight: Math.round(wrapper.getBoundingClientRect().height),
    tableWidth: table.style.width,
    cols: Array.from(table.querySelectorAll('col')).map((c) => (c as HTMLElement).style.width),
    serialLabels: Array.from(table.rows).map((row) => {
      const first = row.children[0] as HTMLElement
      return first.classList.contains('table-serial-export') ? first.textContent : null
    }),
    row3Height: (table.rows[3] as HTMLElement).style.height,
    stickyPosition: getComputedStyle(table.rows[0].children[1]).position,
    bgColor: getComputedStyle(table.rows[0].children[1]).backgroundColor,
    textAlign: getComputedStyle(table.rows[0].children[1]).textAlign,
    verticalAlign: getComputedStyle(table.rows[0].children[1]).verticalAlign,
    rows: table.rows.length,
  }
  prep.remove()

  // Raw (unsanitised) stored content: export must ignore style/invalid values (AC-08).
  const rawIllegal = '<table><tbody><tr>'
    + '<th><p>非法值导出</p></th><th><p>合法值导出</p></th></tr><tr>'
    + '<td data-bg-color="#123456" data-text-align="justify" data-valign="baseline" style="background:red"><p>BAD-VALUES-KEEP</p></td>'
    + '<td data-bg-color="#fde2e2" data-text-align="center" data-valign="middle" style="color:blue"><p>GOOD-VALUES</p></td>'
    + '</tr></tbody></table>'
  const rawProbe = document.createElement('div')
  rawProbe.className = 'doc-body'
  rawProbe.style.cssText = 'position:absolute;left:-9999px;top:0;width:698px'
  rawProbe.innerHTML = rawIllegal
  document.body.appendChild(rawProbe)
  preparePdfTables(rawProbe)
  const rawCells = Array.from(rawProbe.querySelectorAll('td'))
  result.rawIllegalPdf = {
    bad: {
      style: rawCells[0]?.getAttribute('style') ?? '',
      bgAttr: rawCells[0]?.getAttribute('data-bg-color'),
      alignAttr: rawCells[0]?.getAttribute('data-text-align'),
      valignAttr: rawCells[0]?.getAttribute('data-valign'),
      bg: rawCells[0] ? getComputedStyle(rawCells[0]).backgroundColor : '',
      text: rawCells[0]?.textContent ?? '',
    },
    good: {
      style: rawCells[1]?.getAttribute('style') ?? '',
      bgAttr: rawCells[1]?.getAttribute('data-bg-color'),
      alignAttr: rawCells[1]?.getAttribute('data-text-align'),
      valignAttr: rawCells[1]?.getAttribute('data-valign'),
      bg: rawCells[1] ? getComputedStyle(rawCells[1]).backgroundColor : '',
      textAlign: rawCells[1] ? getComputedStyle(rawCells[1]).textAlign : '',
      verticalAlign: rawCells[1] ? getComputedStyle(rawCells[1]).verticalAlign : '',
    },
  }
  rawProbe.remove()

  try {
    const pdfBlob = await pdfFromHtml('表格测试', html)
    result.pdf = { size: pdfBlob.size, base64: await b64(pdfBlob) }
  } catch (error) {
    result.pdfError = String((error as any)?.stack || error)
  }
  try {
    const docxBlob = await docxFromHtml('表格测试', html)
    result.docx = { size: docxBlob.size, base64: await b64(docxBlob) }
  } catch (error) {
    result.docxError = String((error as any)?.stack || error)
  }
  try {
    const rawDocxBlob = await docxFromHtml('非法值测试', rawIllegal)
    result.docxIllegal = { size: rawDocxBlob.size, base64: await b64(rawDocxBlob) }
  } catch (error) {
    result.docxIllegalError = String((error as any)?.stack || error)
  }
  try {
    result.markdown = pageToMarkdown('表格测试', htmlToDoc(html))
    result.markdownNoAlign = !/\|\s*:-/.test(result.markdown) && !/\|\s*-+:\s*\|/.test(result.markdown)
  } catch (error) {
    result.markdownError = String((error as any)?.stack || error)
  }

  try {
    const { tableSerialPlan, rowsFromTableNode, expandTableGrid, gridToTsv } = await import('./editor/tableModel')
    const tableNode = serialDoc.content?.find((n: any) => n.type === 'table')
    const shapes = rowsFromTableNode(tableNode)
    const plan = tableSerialPlan(true, shapes)
    const expanded = expandTableGrid(shapes.map((row: any) => ({ cells: row.cells.map((c: any) => c) })))
    result.copy = {
      labels: plan?.map((row) => row.label),
      columns: expanded.columns,
      tsvFirstColumn: gridToTsv(plan!.map((row) => [row.label ?? ''])),
    }
  } catch (error) {
    result.copyError = String((error as any)?.stack || error)
  }

  const port = new URLSearchParams(location.search).get('resultPort')
  await fetch(`http://127.0.0.1:${port}/result`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify(result),
  })
}

run().catch(async (error) => {
  const port = new URLSearchParams(location.search).get('resultPort')
  await fetch(`http://127.0.0.1:${port}/result`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ fatal: String((error as any)?.stack || error) }),
  })
})
