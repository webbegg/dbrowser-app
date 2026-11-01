// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useDevServerStore } from '@renderer/devServerStore'
import { useRightPanelStore } from '@renderer/rightPanelStore'
import { useTerminalStore } from '@renderer/terminalStore'
import { useDevServerRun } from './useDevServerRun'

let root: Root
let container: HTMLDivElement

function Runner(): React.JSX.Element {
  const { run, dialog } = useDevServerRun('project-1', 'Project 1')
  return (
    <>
      <button type="button" onClick={run}>
        Run
      </button>
      {dialog}
    </>
  )
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  useRightPanelStore.setState({ byProjectId: {} })
  useTerminalStore.setState({ projects: {} })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe('useDevServerRun', () => {
  it('starts the dev server without opening its output anywhere', async () => {
    const startDevServer = vi.fn(async () => 'started' as const)
    useDevServerStore.setState({ startDevServer })
    act(() => root.render(<Runner />))

    await act(async () => container.querySelector('button')?.click())

    expect(startDevServer).toHaveBeenCalledWith('project-1')
    expect(useRightPanelStore.getState().byProjectId).toEqual({})
    expect(useTerminalStore.getState().projects['project-1']?.drawerOpen ?? false).toBe(false)
  })
})
