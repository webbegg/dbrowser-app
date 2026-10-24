import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'

/**
 * Fails the build when the named entry would `require` anything but
 * `electron`: the browser guests' preload is sandboxed and cannot load a
 * shared chunk. The two preloads must not import a common module (the
 * isolated-entries option of electron-vite needs a TTY, so it is not used).
 */
function standaloneEntry(name: string): Plugin {
  return {
    name: 'dbrowser:standalone-entry',
    generateBundle(_options, bundle) {
      const entry = Object.values(bundle).find(
        (output) => output.type === 'chunk' && output.isEntry && output.name === name
      )
      if (!entry || entry.type !== 'chunk') {
        this.error(`The ${name} preload entry was not built.`)
      }
      const imports = [...entry.imports, ...entry.dynamicImports].filter((id) => id !== 'electron')
      if (imports.length > 0) {
        this.error(
          `The ${name} preload must be one file, but it imports ${imports.join(', ')}. ` +
            'Do not import a module the other preload also imports.'
        )
      }
    }
  }
}

const sharedAlias = {
  '@shared': resolve('src/shared')
}

export default defineConfig({
  main: {
    resolve: {
      alias: sharedAlias
    },
    build: {
      rollupOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          // Entry of the pty host utility process, built as its own file
          // (out/main/ptyHost.js) so node-pty never enters the main bundle.
          // src/main/pty/ptyHostProcess.ts forks it by that path; it is not
          // imported with `?modulePath`, which would emit a second copy.
          ptyHost: resolve('src/main/pty/ptyHost.ts')
        }
      }
    }
  },
  preload: {
    resolve: {
      alias: sharedAlias
    },
    build: {
      rollupOptions: {
        input: {
          // out/preload/index.js: the app window's bridge.
          index: resolve('src/preload/index.ts'),
          // out/preload/guest.js: set by main on every browser guest
          // (src/main/preview/guestPreload.ts resolves it by that path).
          guest: resolve('src/preload/guest.ts')
        }
      }
    },
    plugins: [standaloneEntry('guest')]
  },
  renderer: {
    resolve: {
      alias: {
        ...sharedAlias,
        '@renderer': resolve('src/renderer/src'),
        // lucide@0.564's `module` field points at a file the package does not
        // ship (dist/esm/lucide.js); use its real ESM entry.
        lucide: resolve('node_modules/lucide/dist/esm/lucide/src/lucide.js')
      }
    },
    plugins: [
      // Generates src/renderer/src/routeTree.gen.ts from the file routes; it
      // must run before the React plugin.
      tanstackRouter({
        target: 'react',
        autoCodeSplitting: true,
        routesDirectory: resolve('src/renderer/src/routes'),
        generatedRouteTree: resolve('src/renderer/src/routeTree.gen.ts')
      }),
      react(),
      tailwindcss()
    ],
    worker: {
      // `@pierre/diffs`' highlighting worker loads its grammars and Shiki's
      // WASM engine with dynamic imports, which only an ES module worker can split.
      format: 'es'
    }
  }
})
