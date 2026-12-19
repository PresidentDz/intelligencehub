/**
 * End-to-end table export check for PRD AC-04 / AC-05 / AC-06 (PDF, Word, Markdown) plus
 * the schema/CSS rendering of data-bg-color / data-text-align / data-valign.
 *
 * It copies `table-export-fixture.ts` into the Vite root for the duration of the run, starts
 * a temporary Vite dev server and headless Chrome (separate user profile), collects the
 * browser results and checks the real PDF / .docx / Markdown output. Nothing is left in the
 * web tree. Requires Chrome on macOS (override with CHROME_PATH) and network-free npm deps.
 *
 * Usage (from the repository root): `node src/test/table-export-check.mjs`
 */
import http from 'node:http'
import net from 'node:net'
import { spawn } from 'node:child_process'
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const WEB = path.join(ROOT, 'web')
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const { unzipSync, strFromU8 } = await import(pathToFileURL(path.join(WEB, 'node_modules/fflate/esm/index.mjs')).href)

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

let resolveResult
const resultPromise = new Promise((resolve) => { resolveResult = resolve })
let resultPort = 0
const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return }
  if (req.method === 'POST' && req.url === '/result') {
    let body = ''
    req.on('data', (chunk) => { body += chunk })
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'text/plain' })
      res.end('ok')
      let parsed
      try { parsed = JSON.parse(body) } catch (error) { parsed = { fatal: `bad json: ${error}` } }
      resolveResult(parsed)
    })
    return
  }
  res.writeHead(404)
  res.end()
})
resultPort = await freePort()
await new Promise((resolve) => server.listen(resultPort, '127.0.0.1', resolve))

const fixtureTarget = path.join(WEB, 'src/__tableExportCheck.ts')
const htmlTarget = path.join(WEB, '__table_export_check.html')
const vitePort = await freePort()
copyFileSync(path.join(ROOT, 'src/test/table-export-fixture.ts'), fixtureTarget)
writeFileSync(htmlTarget, `<!doctype html><html><head><meta charset="utf-8"><title>table export check</title></head>`
  + `<body><script type="module" src="/src/__tableExportCheck.ts"></script></body></html>\n`)

const cleanup = () => {
  rmSync(fixtureTarget, { force: true })
  rmSync(htmlTarget, { force: true })
}

let vite
let chrome
try {
  vite = spawn(process.execPath, [path.join(WEB, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(vitePort), '--strictPort'], {
    cwd: WEB, stdio: ['ignore', 'pipe', 'pipe'],
  })
  let viteLog = ''
  vite.stdout.on('data', (chunk) => { viteLog += chunk })
  vite.stderr.on('data', (chunk) => { viteLog += chunk })
  const started = Date.now()
  let ready = false
  while (Date.now() - started < 20000) {
    try {
      const response = await fetch(`http://127.0.0.1:${vitePort}/`)
      if (response.status < 500) { ready = true; break }
    } catch { /* still starting */ }
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  if (!ready) throw new Error(`vite did not start:\n${viteLog}`)

  const profileDir = path.join(tmpdir(), `zhixu-table-export-check-${process.pid}`)
  chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    `--user-data-dir=${profileDir}`, '--window-size=1200,1000', '--virtual-time-budget=25000',
    `http://127.0.0.1:${vitePort}/__table_export_check.html?resultPort=${resultPort}`,
  ], { stdio: ['ignore', 'pipe', 'pipe'] })
  let chromeLog = ''
  chrome.stdout.on('data', (chunk) => { chromeLog += chunk })
  chrome.stderr.on('data', (chunk) => { chromeLog += chunk })

  const timeout = new Promise((resolve) => setTimeout(() => resolve({ fatal: 'timeout waiting for browser result' }), 60000))
  const result = await Promise.race([resultPromise, timeout])
  chrome.kill('SIGKILL')
  await new Promise((resolve) => setTimeout(resolve, 300))
  rmSync(profileDir, { recursive: true, force: true })
  if (result.fatal) {
    console.error('FATAL:', result.fatal)
    console.error(chromeLog.slice(-2000))
    process.exitCode = 1
  } else {
    process.exitCode = audit(result)
  }
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  chrome?.kill('SIGKILL')
  vite?.kill('SIGKILL')
  server.close()
  cleanup()
}

function audit(result) {
  const failures = []
  const check = (condition, message) => {
    if (!condition) failures.push(message)
    console.log((condition ? 'PASS ' : 'FAIL ') + message)
  }
  const artifacts = path.join(tmpdir(), `zhixu-table-export-check-${process.pid}`)
  mkdirSync(artifacts, { recursive: true })
  console.log(`artifacts: ${artifacts}`)

  for (const key of ['pdfError', 'docxError', 'docxIllegalError', 'markdownError', 'copyError']) {
    if (result[key]) { failures.push(`${key}: ${result[key]}`); console.log(`FAIL ${key}: ${result[key]}`) }
  }

  // Schema / CSS (AC-02, AC-03, AC-07, AC-08).
  const { css, legacyHtml, roundTripHtml } = result
  check(css.feishu.backgroundColor === 'rgb(253, 226, 226)', 'computed bg #fde2e2')
  check(css.feishu.textAlign === 'center' && css.feishu.verticalAlign === 'middle', 'computed text-align center / vertical-align middle')
  check(css.legacy.backgroundColor === 'rgb(255, 242, 204)', 'sticky legacy cell keeps bg #fff2cc')
  check(css.rgba.backgroundColor === 'rgba(239, 240, 241, 0.6)', 'computed rgba bg')
  check(css.rgba.textAlign === 'right' && css.rgba.verticalAlign === 'bottom', 'computed right / bottom')
  check(legacyHtml.includes('data-bg-color="#fff2cc"') && legacyHtml.includes('data-bg-color="#d9ead3"'), 'legacy colours kept in round trip')
  check(legacyHtml.includes('data-text-align="center"') && legacyHtml.includes('data-valign="middle"'), 'align / valign kept')
  check(legacyHtml.includes('data-text-align="right"') && legacyHtml.includes('data-valign="bottom"'), 'legacy right / bottom kept')
  check(legacyHtml.includes('data-sticky-header="both"') && legacyHtml.includes('data-serial="true"'), 'legacy table attrs kept')
  check(legacyHtml.includes('data-sticky-row="true"') && legacyHtml.includes('height="64"') && legacyHtml.includes('data-sticky-column="true"'), 'legacy sticky / height kept')
  check(legacyHtml.includes('colwidth="150,100"'), 'colwidth kept')
  check(!legacyHtml.includes('javascript:') && !legacyHtml.includes('data-text-align="evil"') && !legacyHtml.includes('data-valign="center"'), 'invalid attrs dropped by schema parse')
  check(!/<td[^>]*style=/.test(legacyHtml), 'schema does not emit inline style on td')
  check(roundTripHtml.includes('data-bg-color="#fff2cc"') && roundTripHtml.includes('data-bg-color="#fde2e2"'), 'round trip keeps both colours')
  check(result.storageSerialEmpty === true, 'stored / round-tripped HTML keeps serial cells empty (no serial text written back)')
  check(!/<t[dh][^>]*style=/.test(roundTripHtml), 'round trip storage has no td/th inline style')

  // PDF DOM prep (AC-04).
  const pp = result.pdfPrepare
  check(pp && pp.wrapperMaxHeight === 'none' && pp.wrapperOverflow === 'visible', 'tableWrapper clipping removed')
  check(pp && pp.wrapperHeight > 800, `long table height kept (got ${pp?.wrapperHeight})`)
  check(pp && pp.rows === 17, 'all 17 rows present')
  check(pp && pp.tableWidth === '498px', `table width from colwidth (got ${pp?.tableWidth})`)
  check(pp && JSON.stringify(pp.cols) === JSON.stringify(['48px', '150px', '100px', '100px', '100px']), `col widths from colwidth (got ${JSON.stringify(pp?.cols)})`)
  check(pp && pp.serialLabels.every((label, i) => label === (i === 0 ? '序号' : String(i))), 'serial labels 序号 + 1..16')
  check(pp && pp.row3Height === '80px', 'row height applied')
  check(pp && pp.stickyPosition === 'static', 'sticky flattened in export host')
  check(pp && pp.bgColor === 'rgb(255, 242, 204)' && pp.textAlign === 'center' && pp.verticalAlign === 'middle', 'styles applied in export host')

  // AC-08: raw stored style / invalid values are ignored by PDF and Word export.
  const rawPdf = result.rawIllegalPdf
  check(rawPdf && !rawPdf.bad.style.includes('background') && rawPdf.bad.bgAttr == null && rawPdf.bad.alignAttr == null && rawPdf.bad.valignAttr == null,
    'PDF export drops raw style and invalid attributes')
  check(rawPdf && rawPdf.bad.bg === 'rgba(0, 0, 0, 0)' && rawPdf.bad.text === 'BAD-VALUES-KEEP', 'PDF export renders no illegal colour and keeps content')
  check(rawPdf && rawPdf.good.bgAttr === '#fde2e2' && rawPdf.good.alignAttr === 'center' && rawPdf.good.valignAttr === 'middle'
    && rawPdf.good.bg === 'rgb(253, 226, 226)' && rawPdf.good.textAlign === 'center' && rawPdf.good.verticalAlign === 'middle',
    'PDF export keeps valid attributes and alignment')
  if (result.docxIllegal) {
    const files = unzipSync(new Uint8Array(Buffer.from(result.docxIllegal.base64, 'base64')))
    const xml = strFromU8(files['word/document.xml'] ?? new Uint8Array())
    writeFileSync(path.join(artifacts, 'illegal-document.xml'), xml)
    check(!xml.includes('123456') && !/w:val="justify"/.test(xml) && !/w:val="baseline"/.test(xml), 'Word export emits no illegal colour/alignment')
    check(xml.includes('FDE2E2') && /<w:jc w:val="center"\/>/.test(xml) && /<w:vAlign w:val="center"\/>/.test(xml) && xml.includes('GOOD-VALUES') && xml.includes('BAD-VALUES-KEEP'),
      'Word export keeps valid attributes and content')
  } else {
    check(false, 'docxIllegal produced: ' + result.docxIllegalError)
  }

  // PDF bytes.
  if (result.pdf) {
    const pdf = Buffer.from(result.pdf.base64, 'base64')
    writeFileSync(path.join(artifacts, 'out.pdf'), pdf)
    const media = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(pdf.toString('latin1'))
    check(!!media && Math.abs(Number(media[1]) - 595.28) < 1, 'PDF uses A4 width 595.28')
    check(!!media && Number(media[2]) > 650, `PDF page grows to keep all rows (height ${media?.[2]})`)
  } else {
    check(false, 'PDF produced')
  }

  // Word (AC-05).
  if (result.docx) {
    const docx = Buffer.from(result.docx.base64, 'base64')
    writeFileSync(path.join(artifacts, 'out.docx'), docx)
    const files = unzipSync(new Uint8Array(docx))
    const xml = strFromU8(files['word/document.xml'] ?? new Uint8Array())
    writeFileSync(path.join(artifacts, 'document.xml'), xml)
    const gridCols = [...xml.matchAll(/<w:gridCol w:w="(\d+)"/g)].map((match) => Number(match[1]))
    check(gridCols.length === 5 && gridCols.reduce((a, b) => a + b, 0) === 9638, `grid 5 cols sum 9638 (got ${gridCols.join(',')})`)
    check(gridCols[0] < gridCols[2] && gridCols[1] > gridCols[2] + 700 && Math.abs(gridCols[2] - gridCols[3]) <= 2, 'colwidth ratios 48:150:100:100:100 kept in Word')
    check(xml.includes('w:fill="FFF2CC"') && xml.includes('w:fill="FDE2E2"'), 'w:shd for both coloured cells')
    check(/<w:jc w:val="center"\/>/.test(xml), 'w:jc center')
    check(/<w:vAlign w:val="center"\/>/.test(xml), 'w:vAlign center')
    check(xml.includes('<w:gridSpan w:val="2"/>'), 'w:gridSpan')
    check(/<w:vMerge w:val="restart"\/>/.test(xml) && /<w:vMerge(?: w:val="continue")?\/>/.test(xml), 'w:vMerge restart + continue')
    check(xml.includes('<w:tblHeader/>'), 'w:tblHeader')
    check(xml.includes('w:fill="F5F6F7"'), 'default header fill')
    const cellTexts = [...xml.matchAll(/<w:tc>[\s\S]*?<\/w:tc>/g)]
      .map((match) => [...match[0].matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((t) => t[1]).join(''))
    check(cellTexts[0] === '序号', `serial header text 序号 (got ${JSON.stringify(cellTexts[0])})`)
    check(cellTexts.filter((text) => /^\d+$/.test(text)).length >= 16 && cellTexts.includes('16'), 'serial digits 1..16 present')
    check(cellTexts.includes('最后一行文本'), 'last row text present')
    check(!/sticky/i.test(xml), 'no sticky markup')
  } else {
    check(false, 'docx produced')
  }

  // Markdown (AC-06 / Q-7).
  if (result.markdown) {
    const markdown = result.markdown
    writeFileSync(path.join(artifacts, 'out.md'), markdown)
    const lines = markdown.split('\n').filter((line) => line.trim().startsWith('|'))
    const parsed = lines.map((line) => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim()))
    check(parsed.length === 18 && parsed.every((row) => row.length === 5), 'Markdown table has 5 columns × (header + 17 rows)')
    check(parsed[0]?.[0] === '序号' && parsed[0]?.[1] === '名称', 'Markdown header row')
    check(parsed[2]?.[0] === '1' && parsed[3]?.[0] === '2' && parsed[17]?.[0] === '16', 'Markdown serial numbers')
    check(parsed[2]?.[1] === '合并格' && parsed[2]?.[2] === '' && parsed[3]?.[1] === '' && parsed[3]?.[2] === '', 'Markdown merged anchor + covered empty cells')
    check(parsed[17]?.[1] === '最后一行文本', 'Markdown last row text')
    check(result.markdownNoAlign && !/style=|data-bg-color|data-valign/.test(markdown), 'Markdown ignores styles')
  } else {
    check(false, 'Markdown produced')
  }

  // Copy helpers (F-06).
  check(JSON.stringify(result.copy?.labels) === JSON.stringify(['序号', ...Array.from({ length: 16 }, (_, i) => String(i + 1))]), 'copy serial labels')
  check(result.copy?.columns === 5, 'copy grid 5 columns')
  check(result.copy?.tsvFirstColumn?.startsWith('序号\n1\n2'), 'copy TSV first column labels')

  console.log(failures.length ? `\n${failures.length} FAILURE(S)` : '\nALL CHECKS PASSED')
  return failures.length ? 1 : 0
}
