// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const seen: Array<Record<string, unknown>> = []

vi.mock('@pierre/diffs/react', () => ({
  CodeView: (props: { options: Record<string, unknown> }) => {
    seen.push(props.options)
    return null
  }
}))
vi.mock('./DiffWorkerPoolProvider', () => ({
  DiffWorkerPoolProvider: ({ children }: { children: React.ReactNode }) => children
}))

const { StyledDiffCodeView } = await import('./StyledDiffCodeView')

describe('StyledDiffCodeView', () => {
  let root: Root
  let container: HTMLDivElement

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    seen.length = 0
  })

  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  })

  it('highlights in the window with the JavaScript engine, whatever the surface asks', async () => {
    await act(async () =>
      root.render(<StyledDiffCodeView items={[]} options={{ diffStyle: 'split' }} />)
    )
    expect(seen.at(-1)).toMatchObject({ diffStyle: 'split', preferredHighlighter: 'shiki-js' })
  })
})
