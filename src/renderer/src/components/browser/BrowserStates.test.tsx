// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useDevServerStore } from '@renderer/devServerStore'
import { EMPTY_DEV_SERVER, type DevServerInfo } from '@renderer/devServerStore.logic'
import { selectProjectRightPanel, useRightPanelStore } from '@renderer/rightPanelStore'
import { BrowserEmptyState } from './BrowserStates'

// Local server discovery polls main; the empty state only needs an empty list.
vi.mock('@renderer/localServersStore', () => ({ useProjectLocalServers: () => [] }))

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

describe('BrowserEmptyState', () => {
  it("opens the right panel on the Run tab to show a starting dev server's output", () => {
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
    act(() =>
      root.render(
        <BrowserEmptyState projectId="project-1" projectTitle="Project 1" onOpen={vi.fn()} />
      )
    )
    const showOutput = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Show output'
    )
    act(() => showOutput?.click())
    expect(selectProjectRightPanel(useRightPanelStore.getState(), 'project-1')).toMatchObject({
      isOpen: true,
      bottomTab: 'run'
    })
  })
})
