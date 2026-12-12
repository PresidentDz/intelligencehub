/**
 * Test loader hooks for the board tests run by `run-tests.mjs` in plain Node.
 *
 * - Resolves an import a test writes without its extension (`./boardModel`) to the
 *   TypeScript source next to it: the browser build resolves it the same way, Node does not.
 * - Fills the two Vite globals the sources read (`import.meta.env`, `import.meta.hot`);
 *   a module under test reaches them through the store's `api` and `toast`.
 */
// The tests run with Vite's development globals: the store's DEV-only test probe is on.
const VITE_GLOBALS = 'const __viteEnv = (import.meta.env ??= {}); __viteEnv.DEV ??= true; __viteEnv.PROD ??= true; import.meta.hot ??= undefined;\n'

export async function load(url, context, next) {
  const result = await next(url, context)
  if (!url.startsWith('file:') || !/\.[cm]?[jt]s$/.test(url)) return result
  const source = String(result.source)
  if (!source.includes('import.meta.')) return result
  return { ...result, source: VITE_GLOBALS + source }
}

export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context)
  } catch (error) {
    if (specifier.startsWith('.') && !/\.[cm]?[jt]sx?$/.test(specifier)) return next(`${specifier}.ts`, context)
    throw error
  }
}
