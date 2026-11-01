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
  it('shows a tab per kind (Dev server, Console, then Network) above the content', () => {
    act(() =>
      root.render(
        <RightPanelTabs activeKind="devServer" onSelectKind={vi.fn()}>
          <p>content</p>
        </RightPanelTabs>
      )
    )
    expect(RIGHT_PANEL_KINDS).toEqual(['devServer', 'console', 'network'])
    const tabs = container.querySelectorAll('[role="tab"]')
    expect([...tabs].map((tab) => tab.textContent)).toEqual(['Dev server', 'Console', 'Network'])
    expect(container.querySelector('[data-right-panel-tab-list]')).not.toBeNull()
    expect(container.querySelector('[data-right-panel-surface-content]')?.textContent).toBe(
      'content'
    )
  })
})
