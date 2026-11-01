// @vitest-environment jsdom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { McpDrivingSnapshot } from '@shared/contracts'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { WorkspacePageHeader } from './WorkspacePageHeader'

let root: Root
let container: HTMLDivElement

/** Makes `projectId` the active workspace, as main's push would. */
function ActiveWorkspace({ projectId }: { projectId: string | null }): null {
  useEffect(() => {
    useActiveWorkspaceStore.setState({ activeProjectId: projectId })
  }, [projectId])
  return null
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Object.assign(window, {
    desktopBridge: {
      onAgentDriving: (listener: (snapshot: McpDrivingSnapshot) => void) => {
        listener({ projectIds: ['p1'] })
        return () => undefined
      }
    }
  })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(window, 'desktopBridge')
})

describe('WorkspacePageHeader', () => {
  it('shows the agent driving indicator for the driven project on screen', async () => {
    await act(async () =>
      root.render(
        <>
          <ActiveWorkspace projectId="p1" />
          <WorkspacePageHeader>
            <h1>Project</h1>
          </WorkspacePageHeader>
        </>
      )
    )
    const header = container.querySelector('header')
    expect(header?.querySelector('h1')?.textContent).toBe('Project')
    expect(header?.querySelector('[role="status"]')?.textContent).toBe('Agent driving')
  })

  it('shows no indicator for a project no agent drives', async () => {
    await act(async () =>
      root.render(
        <>
          <ActiveWorkspace projectId="p2" />
          <WorkspacePageHeader>
            <h1>Project</h1>
          </WorkspacePageHeader>
        </>
      )
    )
    expect(container.querySelector('[role="status"]')).toBeNull()
  })
})
