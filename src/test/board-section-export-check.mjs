/**
 * Cross-end section export check for PRD board-section-and-exit-view F-15 / AC-15.
 *
 * 1. Runs BoardSectionExportTest, which renders the sample board with the Java2D export
 *    (`BoardExportController.render`) and writes target/test-output/section-export/backend.png.
 * 2. Serves a temporary Vite dev server and headless Chrome (separate user profile) with
 *    `board-section-export-fixture.ts`, which renders the same board in the real front-end
 *    export (Konva PNG + jsPDF PDF), runs the page-export placeholder fallback with both PNGs,
 *    and samples every section background / capsule / border / geometry point.
 * 3. Compares front-end, backend and the §5.1 specification colours (ΔRGB ≤ 8) and geometry
 *    relative to the bounding box (≤ 2px).
 *
 * Nothing is left in the web tree. Requires Chrome on macOS (override with CHROME_PATH), offline
 * Maven and no database.
 *
 * Usage (from the repository root): `node src/test/board-section-export-check.mjs`
 */
import http from 'node:http'
import net from 'node:net'
import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const WEB = path.join(ROOT, 'web')
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const BACKEND_PNG = path.join(ROOT, 'target/test-output/section-export/backend.png')
const EXPECTED_BOX = { x: -24, y: 68, width: 828, height: 616 }
const EXPECTED_SIZE = { width: 1656, height: 1232 }
const SAMPLES = [
  ['A background 1', [248, 252, 248]],
  ['A background 2', [248, 252, 248]],
  ['A capsule 1', [46, 161, 33]],
  ['A capsule 2', [46, 161, 33]],
  ['A child rect', [51, 51, 51]],
  ['B background 1', [255, 255, 255]],
  ['B background 2', [255, 255, 255]],
  ['B capsule 1', [100, 106, 115]],
  ['B capsule 2', [100, 106, 115]],
  ['C background 1', [243, 245, 252]],
  ['C background 2', [243, 245, 252]],
  ['C capsule 1', [51, 112, 255]],
  ['C capsule 2 beyond rect', [51, 112, 255]],
  ['above C capsule', [255, 255, 255]],
]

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

function runJavaExport() {
  return new Promise((resolve) => {
    const child = spawn('mvn', ['-o', '-q', '-Dtest=BoardSectionExportTest', 'test'], {
      cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    })
    let log = ''
    child.stdout.on('data', (chunk) => { log += chunk })
    child.stderr.on('data', (chunk) => { log += chunk })
    child.on('error', (error) => resolve({ code: 1, log: String(error) }))
    child.on('exit', (code) => resolve({ code: code ?? 1, log }))
  })
}

const java = await runJavaExport()
if (java.code !== 0) {
  console.error('FATAL: BoardSectionExportTest failed')
  console.error(java.log.slice(-4000))
  process.exit(1)
}
if (!existsSync(BACKEND_PNG)) {
  console.error(`FATAL: backend.png was not written to ${BACKEND_PNG}`)
  process.exit(1)
}

let resolveResult
const resultPromise = new Promise((resolve) => { resolveResult = resolve })
let resultPort = 0
const server = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*')
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return }
  if (req.method === 'GET' && req.url === '/backend.png') {
    res.writeHead(200, { 'Content-Type': 'image/png' })
    res.end(readFileSync(BACKEND_PNG))
    return
  }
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

const fixtureTarget = path.join(WEB, 'src/__boardSectionExportCheck.ts')
const htmlTarget = path.join(WEB, '__board_section_export_check.html')
const vitePort = await freePort()
copyFileSync(path.join(ROOT, 'src/test/board-section-export-fixture.ts'), fixtureTarget)
writeFileSync(htmlTarget, `<!doctype html><html><head><meta charset="utf-8"><title>board section export check</title></head>`
  + `<body><script type="module" src="/src/__boardSectionExportCheck.ts"></script></body></html>\n`)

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

  const profileDir = path.join(tmpdir(), `zhixu-board-section-export-${process.pid}`)
  chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    `--user-data-dir=${profileDir}`, '--window-size=1200,1000', '--virtual-time-budget=30000',
    `http://127.0.0.1:${vitePort}/__board_section_export_check.html?resultPort=${resultPort}`,
  ], { stdio: ['ignore', 'pipe', 'pipe'] })
  let chromeLog = ''
  chrome.stdout.on('data', (chunk) => { chromeLog += chunk })
  chrome.stderr.on('data', (chunk) => { chromeLog += chunk })

  const timeout = new Promise((resolve) => setTimeout(() => resolve({ fatal: 'timeout waiting for browser result' }), 75000))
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

function delta(a, b) {
  return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]))
}

function audit(result) {
  const failures = []
  const check = (condition, message) => {
    if (!condition) failures.push(message)
    console.log((condition ? 'PASS ' : 'FAIL ') + message)
  }
  const artifacts = path.join(tmpdir(), `zhixu-board-section-export-${process.pid}`)
  mkdirSync(artifacts, { recursive: true })
  console.log(`backend png: ${BACKEND_PNG}`)
  console.log(`artifacts: ${artifacts}`)
  writeFileSync(path.join(artifacts, 'result.json'), JSON.stringify(result, null, 2))

  const box = result.box ?? {}
  check(box.x === EXPECTED_BOX.x && box.y === EXPECTED_BOX.y
    && box.width === EXPECTED_BOX.width && box.height === EXPECTED_BOX.height,
    `content bbox includes all section rects and capsules (${JSON.stringify(box)})`)

  const front = result.frontend ?? {}
  const back = result.backend ?? {}
  check(front.width === EXPECTED_SIZE.width && front.height === EXPECTED_SIZE.height,
    `front-end PNG size ${front.width}×${front.height} = ${EXPECTED_SIZE.width}×${EXPECTED_SIZE.height}`)
  check(back.width === EXPECTED_SIZE.width && back.height === EXPECTED_SIZE.height,
    `backend PNG size ${back.width}×${back.height} = ${EXPECTED_SIZE.width}×${EXPECTED_SIZE.height}`)
  check(result.frontendReported?.width === EXPECTED_SIZE.width && result.frontendReported?.height === EXPECTED_SIZE.height,
    'front-end export report matches the PNG pixels')

  for (const [key, expected] of SAMPLES) {
    const f = front.samples?.[key]
    const b = back.samples?.[key]
    check(!!f && delta(f, expected) <= 8,
      `front ${key} matches spec ${expected} (got ${JSON.stringify(f)}, Δ=${f ? delta(f, expected) : 'n/a'})`)
    check(!!b && delta(b, expected) <= 8,
      `backend ${key} matches spec ${expected} (got ${JSON.stringify(b)}, Δ=${b ? delta(b, expected) : 'n/a'})`)
    check(!!f && !!b && delta(f, b) <= 8,
      `${key} front vs backend ΔRGB ≤ 8 (${f ? delta(f, b) : 'n/a'})`)
  }

  for (const [label, data] of [['front', front], ['backend', back]]) {
    check((data.borderPixels ?? 0) > 20 && (data.gapPixels ?? 0) > 20,
      `${label} no-fill border is dashed #8f959e (border px=${data.borderPixels}, gap px=${data.gapPixels})`)
    check(typeof data.capsuleATopRow === 'number' && Math.abs(data.capsuleATopRow - 48) <= 2,
      `${label} capsule A top edge at bbox row ${data.capsuleATopRow} (expected 48 ±2)`)
    check(typeof data.capsuleCRightX === 'number' && Math.abs((data.capsuleCRightX + 1) - 688) <= 2,
      `${label} long capsule right edge at bbox x ${data.capsuleCRightX + 1} (expected 688 ±2)`)
  }

  const summary = result.summary ?? {}
  check(summary.capsuleA?.width === 97 && summary.capsuleA?.height === 24 && summary.capsuleA?.y === 92,
    `capsule A geometry ${JSON.stringify(summary.capsuleA)}`)
  check(summary.capsuleB?.width === 52 && summary.capsuleB?.height === 24 && summary.capsuleB?.y === 92,
    `capsule B geometry ${JSON.stringify(summary.capsuleB)}`)
  check(summary.capsuleC?.width === 320 && summary.capsuleC?.height === 24 && summary.capsuleC?.y === 492,
    `capsule C geometry capped at 320 ${JSON.stringify(summary.capsuleC)}`)

  check(result.pdf?.header === '%PDF-' && result.pdf?.size > 1000,
    `PDF produced (${result.pdf?.size} bytes, header ${result.pdf?.header})`)

  for (const [label, fallback] of [['frontend PNG', result.fallbackFrontend], ['backend PNG', result.fallbackBackend]]) {
    check(fallback?.rendered === 1 && fallback?.fallback === 0 && fallback?.hasImg === true,
      `page-export fallback (${label}) replaces the placeholder (${JSON.stringify({ rendered: fallback?.rendered, fallback: fallback?.fallback, hasImg: fallback?.hasImg })})`)
    for (const [key, expected] of SAMPLES) {
      const got = fallback?.analyzed?.samples?.[key]
      check(!!got && delta(got, expected) <= 8,
        `fallback (${label}) ${key} contains the section drawing (got ${JSON.stringify(got)})`)
    }
  }
  check(result.fallbackMissing?.rendered === 0 && result.fallbackMissing?.fallback === 1
    && result.fallbackMissing?.hasImg === false && (result.fallbackMissing?.text ?? '').includes('［画板］'),
    'a board that cannot be drawn still degrades to ［画板］')

  console.log(failures.length ? `\n${failures.length} FAILURE(S)` : '\nALL CHECKS PASSED')
  return failures.length ? 1 : 0
}
