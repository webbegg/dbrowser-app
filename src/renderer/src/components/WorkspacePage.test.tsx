// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { WorkspacePage } from './WorkspacePage'

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function heading(): HTMLHeadingElement {
  const element = container.querySelector('h1')
  if (!element) throw new Error('missing h1')
  return element
}

describe('WorkspacePage', () => {
  it('shows the title in a breadcrumb by default', () => {
    act(() => root.render(<WorkspacePage title="Settings">content</WorkspacePage>))
    expect(heading().textContent).toBe('Settings')
    expect(heading().className).not.toContain('sr-only')
    expect(container.querySelector('[aria-label="Settings breadcrumb"]')).not.toBeNull()
  })

  it('puts the page controls in place of the breadcrumb, keeping a hidden heading', () => {
    act(() =>
      root.render(
        <WorkspacePage
          title="My project"
          fill
          titlebar={<div data-testid="controls">controls</div>}
          headerActions={<button type="button">More</button>}
        >
          content
        </WorkspacePage>
      )
    )
    expect(heading().textContent).toBe('My project')
    expect(heading().className).toContain('sr-only')
    expect(container.querySelector('[aria-label="My project breadcrumb"]')).toBeNull()
    const controls = container.querySelector('[data-testid="controls"]')
    expect(controls).not.toBeNull()
    // The controls share the titlebar with the heading and the actions.
    const titlebar = heading().parentElement
    expect(titlebar?.contains(controls)).toBe(true)
    expect(titlebar?.querySelector('button')?.textContent).toBe('More')
  })
})
