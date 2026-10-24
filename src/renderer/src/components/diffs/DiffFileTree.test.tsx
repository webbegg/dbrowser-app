// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DiffFileTree } from './DiffFileTree'

describe('DiffFileTree', () => {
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

  const labels = (): string[] =>
    [...container.querySelectorAll('li button')].map((button) => button.textContent ?? '')

  it('lists folders and files in reading order, picks a file and folds a folder', async () => {
    const onSelectFile = vi.fn()
    await act(async () =>
      root.render(
        <DiffFileTree
          ariaLabel="Files"
          entries={[
            { path: 'src/lib/a.ts', status: 'added' },
            { path: 'src/b.ts', status: 'renamed' },
            { path: 'logo.png', status: 'modified' }
          ]}
          selectedPath="src/b.ts"
          onSelectFile={onSelectFile}
        />
      )
    )
    expect(labels()).toEqual(['src', 'lib', 'a.tsAAdded', 'b.tsRRenamed', 'logo.pngMModified'])
    expect(container.querySelector('[aria-current="true"]')?.textContent).toContain('b.ts')

    const file = [...container.querySelectorAll('li button')].find((button) =>
      button.textContent?.startsWith('a.ts')
    )
    await act(async () => (file as HTMLButtonElement).click())
    expect(onSelectFile).toHaveBeenCalledWith('src/lib/a.ts')

    const folder = [...container.querySelectorAll('li button')].find(
      (button) => button.textContent === 'lib'
    )
    await act(async () => (folder as HTMLButtonElement).click())
    expect(labels()).toEqual(['src', 'lib', 'b.tsRRenamed', 'logo.pngMModified'])
    expect(folder?.getAttribute('aria-expanded')).toBe('false')
  })

  it('offers to collapse again once every folder on screen is open, hidden chain links aside', async () => {
    await act(async () =>
      root.render(
        <DiffFileTree
          ariaLabel="Files"
          entries={[
            { path: 'apps/web/src/a.ts', status: 'modified' },
            { path: 'apps/web/src/b.ts', status: 'modified' }
          ]}
          onSelectFile={() => undefined}
        />
      )
    )
    const toggleAll = (): HTMLButtonElement | null =>
      container.querySelector('button[aria-label$="all folders"]')
    expect(toggleAll()?.getAttribute('aria-label')).toBe('Collapse all folders')
    await act(async () => toggleAll()?.click())
    expect(labels()).toEqual(['apps/web/src'])
    expect(toggleAll()?.getAttribute('aria-label')).toBe('Expand all folders')

    // Opening the one folder row by hand leaves nothing folded on screen.
    const folder = [...container.querySelectorAll('li button')].find(
      (button) => button.textContent === 'apps/web/src'
    )
    await act(async () => (folder as HTMLButtonElement).click())
    expect(labels()).toEqual(['apps/web/src', 'a.tsMModified', 'b.tsMModified'])
    expect(toggleAll()?.getAttribute('aria-label')).toBe('Collapse all folders')
  })
})
