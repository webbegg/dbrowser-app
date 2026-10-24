// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const calls: string[] = []
/** How the next pool behaves: started, failing to start, or failing once it ran. */
const pool = {
  initialized: true,
  working: true,
  failInitialize: false,
  notify: [] as Array<() => void>
}

vi.mock('@pierre/diffs', () => ({
  preloadHighlighter: vi.fn(async (options: { preferredHighlighter: string }) => {
    calls.push(`window highlighter: ${options.preferredHighlighter}`)
  })
}))
vi.mock('@pierre/diffs/worker/worker.js?worker', () => ({ default: class {} }))
vi.mock('@pierre/diffs/worker', () => ({
  WorkerPoolManager: class {
    constructor(
      options: { poolSize: number },
      render: { preferredHighlighter: string; theme: string }
    ) {
      calls.push(`pool of ${options.poolSize}: ${render.preferredHighlighter}, ${render.theme}`)
    }
    isInitialized(): boolean {
      return pool.initialized
    }
    isWorkingPool(): boolean {
      return pool.working
    }
    async initialize(): Promise<void> {
      if (pool.failInitialize) {
        pool.working = false
        throw new Error('no workers')
      }
      pool.initialized = true
    }
    subscribeToStatChanges(callback: () => void): () => void {
      const notify = (): void => callback()
      pool.notify.push(notify)
      return () => {
        pool.notify = pool.notify.filter((entry) => entry !== notify)
      }
    }
    getDiffRenderOptions(): { theme: string } {
      return { theme: 'pierre-dark' }
    }
    async setRenderOptions(): Promise<void> {
      calls.push('theme changed')
    }
    terminate(): void {
      calls.push('terminated')
    }
  }
}))

const { useWorkerPool } = await import('@pierre/diffs/react')
const { DiffWorkerPoolProvider } = await import('./DiffWorkerPoolProvider')

/** What a viewer under the provider is handed: the pool, or nothing so it highlights in the window. */
function PoolProbe(): React.JSX.Element {
  return <p>{useWorkerPool() === undefined ? 'window' : 'workers'}</p>
}

describe('DiffWorkerPoolProvider', () => {
  let root: Root
  let container: HTMLDivElement

  beforeEach(() => {
    Object.assign(pool, { initialized: true, working: true, failInitialize: false, notify: [] })
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  it('creates the window’s highlighter with the JavaScript engine before the WASM workers', async () => {
    vi.stubGlobal('navigator', { ...navigator, hardwareConcurrency: 8 })
    await act(async () =>
      root.render(
        <DiffWorkerPoolProvider>
          <p>diff</p>
        </DiffWorkerPoolProvider>
      )
    )
    expect(container.textContent).toBe('diff')
    // The pool also tokenizes in the window with a shared highlighter the first caller creates;
    // the window's CSP refuses WASM, so the window's must be the JavaScript engine.
    expect(calls).toEqual(['window highlighter: shiki-js', 'pool of 4: shiki-wasm, pierre-dark'])
  })

  it('hands viewers the pool while it works', async () => {
    await act(async () =>
      root.render(
        <DiffWorkerPoolProvider>
          <PoolProbe />
        </DiffWorkerPoolProvider>
      )
    )
    expect(container.textContent).toBe('workers')
  })

  it('hands viewers no pool once the workers fail to start, so the window highlights', async () => {
    Object.assign(pool, { initialized: false, failInitialize: true })
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await act(async () =>
      root.render(
        <DiffWorkerPoolProvider>
          <PoolProbe />
        </DiffWorkerPoolProvider>
      )
    )
    expect(container.textContent).toBe('window')
  })

  it('moves viewers to the window when the workers fail later', async () => {
    await act(async () =>
      root.render(
        <DiffWorkerPoolProvider>
          <PoolProbe />
        </DiffWorkerPoolProvider>
      )
    )
    expect(container.textContent).toBe('workers')
    await act(async () => {
      pool.working = false
      for (const notify of pool.notify) notify()
    })
    expect(container.textContent).toBe('window')
  })
})
