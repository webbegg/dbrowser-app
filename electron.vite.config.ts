import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'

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
          // The pty host utility process (src/main/pty/ptyHostProcess.ts)
          // gets its own entry so node-pty never enters the main bundle.
          ptyHost: resolve('src/main/pty/ptyHost.ts')
        }
      }
    }
  },
  preload: {
    resolve: {
      alias: sharedAlias
    }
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
    ]
  }
})
