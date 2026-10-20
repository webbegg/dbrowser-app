// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { RIGHT_PANEL_KINDS } from '@renderer/rightPanelStore'
import { RightPanelTabs } from './RightPanelTabs'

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

describe('RightPanelTabs', () => {
  it('shows a tab per kind and the active tab content, labelled by its tab', () => {
    const onSelectKind = vi.fn()
    act(() =>
      root.render(
        <RightPanelTabs activeKind="environment" onSelectKind={onSelectKind}>
          <p>content</p>
        </RightPanelTabs>
      )
    )
    const tabs = [...container.querySelectorAll<HTMLElement>('[role="tab"]')]
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Environment'])
    expect(tabs).toHaveLength(RIGHT_PANEL_KINDS.length)
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true')

    const content = container.querySelector<HTMLElement>('[role="tabpanel"]')
    expect(content?.textContent).toBe('content')
    expect(content?.getAttribute('aria-labelledby')).toBe(tabs[0]?.id)
    // Selecting the tab already shown asks for nothing.
    act(() => tabs[0]?.click())
    expect(onSelectKind).not.toHaveBeenCalled()
  })
})
