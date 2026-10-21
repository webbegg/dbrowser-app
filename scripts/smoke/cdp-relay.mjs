// Bundles `cdp-relay.main.ts` with Vite and runs it in Electron:
// `node scripts/smoke/cdp-relay.mjs`. Needs a display (it opens a hidden
// window) and `pnpm install` (electron, playwright-core). No browser download:
// Playwright drives the Electron guest over the app's own CDP endpoint.
import { spawn } from 'node:child_process'
import { rm } from 'node:fs/promises'
import { builtinModules, createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const root = resolve(fileURLToPath(import.meta.url), '../../..')
// Inside the app so Electron resolves the externals from its node_modules.
const outDir = join(root, 'out', 'smoke-cdp-relay')
try {
  await build({
    root,
    configFile: false,
    logLevel: 'warn',
    resolve: { alias: { '@shared': join(root, 'src/shared') } },
    build: {
      ssr: join(root, 'scripts/smoke/cdp-relay.main.ts'),
      outDir,
      emptyOutDir: true,
      minify: false,
      rollupOptions: {
        external: [
          'electron',
          'ws',
          'playwright-core',
          ...builtinModules,
          ...builtinModules.map((name) => `node:${name}`)
        ],
        output: { format: 'cjs', entryFileNames: 'main.cjs' }
      }
    }
  })
  const electron = createRequire(join(root, 'package.json'))('electron')
  const code = await new Promise((done) => {
    const child = spawn(electron, [join(outDir, 'main.cjs')], {
      cwd: root,
      stdio: 'inherit'
    })
    child.on('exit', (exitCode) => done(exitCode ?? 1))
  })
  process.exitCode = code
} finally {
  await rm(outDir, { recursive: true, force: true })
}
