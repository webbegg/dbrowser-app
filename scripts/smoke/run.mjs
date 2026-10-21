// Bundles a smoke's Electron main entry (`scripts/smoke/<name>.main.ts`) with
// Vite and runs it in Electron: `node scripts/smoke/run.mjs <name>`, e.g.
// `cdp-relay`, `mcp`, `automation`, `capture`, `pick` or `registration`
// (`pnpm smoke:cdp`, `pnpm smoke:mcp`, `pnpm smoke:automation`,
// `pnpm smoke:capture`, `pnpm smoke:pick`, `pnpm smoke:registration`). The
// browser guests' preload is bundled too, laid out like the app's build
// (`main/main.cjs` next to `preload/guest.js`), so
// `resolveGuestPreload(__dirname)` finds it. Needs a display (smokes open a
// hidden window) and `pnpm install`. No browser download:
// the smokes drive Electron's own guests. Dependencies stay external so
// Electron loads them from the app's node_modules, as the packaged app does.
import { spawn } from 'node:child_process'
import { access, rm } from 'node:fs/promises'
import { builtinModules, createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'

const root = resolve(fileURLToPath(import.meta.url), '../../..')
const name = process.argv[2] ?? ''
const entry = join(root, `scripts/smoke/${name}.main.ts`)
const entryExists = await access(entry).then(
  () => true,
  () => false
)
if (!/^[a-z0-9-]+$/.test(name) || !entryExists) {
  console.error('Usage: node scripts/smoke/run.mjs <name> (scripts/smoke/<name>.main.ts)')
  process.exit(2)
}

// Inside the app so Electron resolves the externals from its node_modules.
const outDir = join(root, 'out', `smoke-${name}`)
try {
  await build({
    root,
    configFile: false,
    logLevel: 'warn',
    resolve: { alias: { '@shared': join(root, 'src/shared') } },
    build: {
      ssr: entry,
      outDir,
      emptyOutDir: true,
      minify: false,
      rollupOptions: {
        external: [
          'electron',
          'ws',
          'playwright-core',
          'zod',
          /^@modelcontextprotocol\/sdk\//,
          ...builtinModules,
          ...builtinModules.map((module) => `node:${module}`)
        ],
        output: { format: 'cjs', entryFileNames: 'main/main.cjs' }
      }
    }
  })
  // The guest preload, as one sandbox-loadable file (only `electron` external).
  await build({
    root,
    configFile: false,
    logLevel: 'warn',
    resolve: { alias: { '@shared': join(root, 'src/shared') } },
    ssr: { noExternal: true },
    build: {
      ssr: join(root, 'src/preload/guest.ts'),
      outDir: join(outDir, 'preload'),
      emptyOutDir: false,
      minify: false,
      rollupOptions: {
        external: ['electron'],
        output: { format: 'cjs', entryFileNames: 'guest.js' }
      }
    }
  })
  const electron = createRequire(join(root, 'package.json'))('electron')
  const code = await new Promise((done) => {
    const child = spawn(electron, [join(outDir, 'main', 'main.cjs')], {
      cwd: root,
      stdio: 'inherit'
    })
    child.on('exit', (exitCode) => done(exitCode ?? 1))
  })
  process.exitCode = code
} finally {
  await rm(outDir, { recursive: true, force: true })
}
