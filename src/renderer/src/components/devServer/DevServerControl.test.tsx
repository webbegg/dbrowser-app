// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { useDevServerStore } from '@renderer/devServerStore'
import { EMPTY_DEV_SERVER, type DevServerInfo } from '@renderer/devServerStore.logic'
import { selectProjectRightPanel, useRightPanelStore } from '@renderer/rightPanelStore'
import { DevServerControl } from './DevServerControl'

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  useRightPanelStore.setState({ byProjectId: {} })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('DevServerControl', () => {
  it("opens the right panel on the Run tab to show the dev server's output", () => {
    useDevServerStore.setState({
      projects: {
        'project-1': {
          ...EMPTY_DEV_SERVER,
          state: { status: 'starting' },
          info: { terminalId: 'dev-1' } as DevServerInfo,
          run: 1
        }
      }
    })
    useRightPanelStore.getState().toggle('project-1')
    useRightPanelStore.getState().openBottomTab('project-1', 'console')
    useRightPanelStore.getState().toggleBottomCollapsed('project-1')
    useRightPanelStore.getState().close('project-1')
    act(() => root.render(<DevServerControl projectId="project-1" projectTitle="Project 1" />))

    act(() =>
      container
        .querySelector<HTMLButtonElement>('button[aria-label="Show dev server output"]')
        ?.click()
    )
    expect(selectProjectRightPanel(useRightPanelStore.getState(), 'project-1')).toMatchObject({
      isOpen: true,
      bottomTab: 'run',
      bottomCollapsed: false
    })
  })
})
