// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const calls: string[] = []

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
      return true
    }
    isWorkingPool(): boolean {
      return true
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

const { DiffWorkerPoolProvider } = await import('./DiffWorkerPoolProvider')

describe('DiffWorkerPoolProvider', () => {
  let root: Root
  let container: HTMLDivElement

  beforeEach(() => {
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
})
