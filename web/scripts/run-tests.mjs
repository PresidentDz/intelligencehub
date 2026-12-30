/**
 * Runs the board unit tests in Node.
 *
 * The repository has no test runner. The tests are TypeScript modules that only import
 * other TypeScript modules (no DOM, no `.vue`); they stub `fetch`. Node 22 strips the types
 * itself, and `ts-resolve.mjs` adds the `.ts` extension a test omits and fills the Vite
 * globals the sources read. The store test drives the real `enqueueOps` / `flush` /
 * `toWireOps` path (behind `api.ts`), which is what the browser runs. The result is a normal
 * Node run: a thrown assertion makes this script exit non-zero.
 *
 * Usage: `npm run test:board` (or `node scripts/run-tests.mjs <path-to-test.ts> ...`).
 */
import { register } from 'node:module'
import { spawn } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
register(pathToFileURL(path.join(here, 'ts-resolve.mjs')).href)

const files = process.argv.slice(2).filter((arg) => !arg.startsWith('-'))
// `copy2LineTool.ts` guards the editor's drawn line (`insertLine`) ends on the served row,
// and keeps the retired `addNode` + `attachConnector` path as AC-29 evidence, not as a red.
const tests = files.length
  ? files
  : ['src/board/boardModel.test.ts', 'src/board/boardHistory.test.ts', 'src/board/boardB.test.ts', 'src/board/boardInteraction.test.ts', 'src/board/boardOps.test.ts', 'src/board/boardActions.test.ts', 'src/board/r6HistoryKey.test.ts', 'src/board/ac23UndoRemove.test.ts', 'src/board/ac29Guard.test.ts', 'src/board/copy2Endpoints.test.ts', 'src/board/copy2LineEnds.test.ts', 'src/board/copy2LineTool.ts', 'src/board/copy2PasteUndo.test.ts', 'src/board/d2Steps.test.ts', 'src/board/undoReopen.test.ts', 'src/editor/articleHistory.test.ts', 'src/board/cursorPresence.test.ts', 'src/board/cursorRefresh.test.ts', 'src/board/remoteCursorAnchor.test.ts', 'src/board/boardPreview.test.ts', 'src/board/boardSection.test.ts', 'src/board/boardSectionStore.test.ts', 'src/board/boardPresence.test.ts', 'src/board/boardEvents.test.ts', 'src/editor/tableModel.test.ts', 'src/editor/tableInteractions.test.ts', 'src/editor/tableCommands.test.ts', 'src/editor/tableClipboard.test.ts', 'src/editor/tableKeyboard.test.ts', 'src/editor/blockIndent.test.ts', 'src/editor/linkEdit.test.ts', 'src/editor/linkHeadings.test.ts', 'src/editor/linkOpen.test.ts', 'src/editor/blockCursorHint.test.ts', 'src/stores/authSession.test.ts', 'src/departmentRules.test.ts', 'src/permissionRules.test.ts', 'src/modalFocus.test.ts', '../src/test/board-section-export.test.ts']

/**
 * One test file at a time, for at most `TIMEOUT_MS`: a test that leaves a handle open (a
 * timer of the store, a connection) must not hang the whole run.
 */
const TIMEOUT_MS = 45000
function run(file) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', path.resolve(process.cwd(), file)], {
      stdio: 'inherit',
      env: { ...process.env, NODE_OPTIONS: [process.env.NODE_OPTIONS, `--import=${pathToFileURL(path.join(here, 'ts-register.mjs')).href}`].filter(Boolean).join(' ') },
    })
    const timer = setTimeout(() => {
      console.error(`${file}: no exit after ${TIMEOUT_MS} ms (killed)`)
      child.kill('SIGKILL')
    }, TIMEOUT_MS)
    child.on('exit', (code, signal) => {
      clearTimeout(timer)
      resolve(code === 0 ? 0 : code ?? signal ?? 1)
    })
  })
}

const started = Date.now()
let failed = 0
for (const file of tests) {
  const code = await run(file)
  if (code !== 0) {
    failed += 1
    console.error(`${file}: FAILED`)
  }
}
console.log(`${failed ? 'FAILED' : 'ok'} ${tests.length} test file(s) in ${Date.now() - started} ms`)

if (failed) {
  console.error(`${failed} test file(s) failed`)
  process.exit(1)
}
