// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The worker pool `@pierre/diffs` highlights in: one pool for every diff on
 * screen, sized from the machine's cores, created when the first viewer
 * mounts and terminated once the last has been gone for 30 s. Its theme
 * follows the app's light or dark appearance. Until the pool is ready the
 * viewer waits rather than queueing highlight work a blank first render
 * would retry; a pool that fails falls back to the window's highlighter.
 *
 * The workers are a Vite module worker, so they ship as the app's own files
 * in development and in the build.
 */
import { preloadHighlighter } from '@pierre/diffs'
import { WorkerPoolContext, useWorkerPool } from '@pierre/diffs/react'
import { WorkerPoolManager } from '@pierre/diffs/worker'
import DiffsWorker from '@pierre/diffs/worker/worker.js?worker'
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'

import { useTheme } from '../../hooks/useTheme'
import { resolveDiffThemeName, type DiffThemeName } from '../../lib/diffRendering'
import { WINDOW_HIGHLIGHTER, WORKER_HIGHLIGHTER } from '../../lib/syntaxHighlighting'
import { createDiffWorkerPoolRegistry, diffWorkerPoolSize } from './diffWorkerPool.logic'

const DIFF_WORKER_IDLE_TTL_MS = 30_000

/** Created with the theme on screen; later changes go through `DiffWorkerThemeSync`. */
const registry = createDiffWorkerPoolRegistry({
  idleMs: DIFF_WORKER_IDLE_TTL_MS,
  create: (theme: DiffThemeName) => {
    // The pool also tokenizes in the window, with the shared highlighter the
    // first caller creates and every later one reuses whatever engine it asks
    // for. Creating it first with the JavaScript engine keeps WASM out of the
    // window, whose CSP refuses it; the workers still get WASM.
    preloadHighlighter({
      themes: [theme],
      langs: ['text'],
      preferredHighlighter: WINDOW_HIGHLIGHTER
    }).catch((cause: unknown) => {
      console.error('Could not start the diff highlighter.', cause)
    })
    return new WorkerPoolManager(
      {
        workerFactory: () => new DiffsWorker(),
        poolSize: diffWorkerPoolSize(
          typeof navigator === 'undefined' ? undefined : navigator.hardwareConcurrency
        ),
        totalASTLRUCacheSize: 240
      },
      {
        theme,
        preferredHighlighter: WORKER_HIGHLIGHTER,
        tokenizeMaxLineLength: 1_000,
        useTokenTransformer: true
      }
    )
  }
})

function DiffWorkerThemeSync({ themeName }: { themeName: DiffThemeName }): null {
  const workerPool = useWorkerPool()
  useEffect(() => {
    if (!workerPool) return
    const current = workerPool.getDiffRenderOptions()
    if (current.theme === themeName) return
    workerPool.setRenderOptions({ ...current, theme: themeName }).catch((cause: unknown) => {
      console.error('Could not change the diff theme.', cause)
    })
  }, [themeName, workerPool])
  return null
}

/** Waits for the pool to start; a pool that fails leaves the window's highlighter in charge. */
function DiffWorkerReady({ children }: { children?: ReactNode }): ReactNode {
  const workerPool = useWorkerPool()
  const [readyPool, setReadyPool] = useState<WorkerPoolManager>()
  const ready = workerPool
    ? readyPool === workerPool || workerPool.isInitialized() || !workerPool.isWorkingPool()
    : typeof window === 'undefined'

  useEffect(() => {
    if (ready || !workerPool) return
    let mounted = true
    const finish = (): void => {
      if (mounted) setReadyPool(workerPool)
    }
    workerPool.initialize().then(finish, (cause: unknown) => {
      console.error('The diff workers could not start; highlighting in the window.', cause)
      finish()
    })
    return () => {
      mounted = false
    }
  }, [ready, workerPool])

  return ready ? (
    children
  ) : (
    <div
      role="status"
      className="flex min-h-0 flex-1 items-center justify-center p-4 text-xs text-muted-foreground"
    >
      Loading code...
    </div>
  )
}

export function DiffWorkerPoolProvider({ children }: { children?: ReactNode }): React.JSX.Element {
  const { resolvedTheme } = useTheme()
  const themeName = resolveDiffThemeName(resolvedTheme)
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (typeof window === 'undefined') return () => undefined
      // A theme change subscribes again: the release and the acquire keep the same pool.
      registry.acquire(themeName)
      onStoreChange()
      return () => registry.release()
    },
    [themeName]
  )
  const workerPool = useSyncExternalStore(subscribe, registry.current, () => undefined)

  return (
    <WorkerPoolContext value={workerPool}>
      <DiffWorkerThemeSync themeName={themeName} />
      <DiffWorkerReady>{children}</DiffWorkerReady>
    </WorkerPoolContext>
  )
}
