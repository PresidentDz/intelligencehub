/**
 * Runs the board unit tests in Node.
 *
 * The repository has no test runner. The tests are TypeScript modules that only import
 * other TypeScript modules (no DOM, no `.vue`, no network), so this script bundles each of
 * them with the Vite that is already a dev dependency and imports the bundle. The result
 * is a normal Node run: a thrown assertion makes this script exit non-zero.
 *
 * Usage: `npm run test:board` (or `node scripts/run-tests.mjs <path-to-test.ts> ...`).
 */
import { build } from 'vite'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const files = process.argv.slice(2).filter((arg) => !arg.startsWith('-'))
const tests = files.length
  ? files
  : ['src/board/boardModel.test.ts', 'src/board/boardHistory.test.ts', 'src/board/boardB.test.ts']

let failed = 0
for (const file of tests) {
  const outDir = await mkdtemp(path.join(tmpdir(), 'board-test-'))
  try {
    await build({
      configFile: false,
      logLevel: 'silent',
      build: {
        ssr: true,
        outDir,
        emptyOutDir: true,
        lib: { entry: path.resolve(process.cwd(), file), formats: ['es'], fileName: 'test' },
        rollupOptions: { external: [] },
      },
    })
    const bundle = (await readdir(outDir)).find((name) => name.endsWith('.js'))
    if (!bundle) throw new Error(`no bundle was written for ${file}`)
    await import(pathToFileURL(path.join(outDir, bundle)).href)
  } catch (error) {
    failed += 1
    console.error(`${file}: FAILED`)
    console.error(error instanceof Error ? error.message : error)
  } finally {
    await rm(outDir, { recursive: true, force: true })
  }
}

if (failed) {
  console.error(`${failed} test file(s) failed`)
  process.exit(1)
}
