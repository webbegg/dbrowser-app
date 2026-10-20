// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { Menu, MenuPopup } from '@renderer/components/ui/menu'
import { selectProjectRightPanel, useRightPanelStore } from '@renderer/rightPanelStore'
import { EnvironmentMenuItem } from './EnvironmentMenuItem'

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.localStorage.clear()
  useRightPanelStore.setState({ byProjectId: {} })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('EnvironmentMenuItem', () => {
  it("opens the project's right panel on the Environment tab", () => {
    act(() =>
      root.render(
        <Menu open>
          <MenuPopup>
            <EnvironmentMenuItem projectId="project-1" />
          </MenuPopup>
        </Menu>
      )
    )
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (element) => element.textContent === 'Environment'
    )
    if (!item) throw new Error('missing Environment item')
    act(() => item.click())
    expect(selectProjectRightPanel(useRightPanelStore.getState(), 'project-1')).toEqual({
      isOpen: true,
      activeKind: 'environment'
    })
  })
})
