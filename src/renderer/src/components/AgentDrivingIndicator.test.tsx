// @vitest-environment jsdom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { McpDrivingSnapshot } from '@shared/contracts'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { ActiveProjectAgentDrivingIndicator, AgentDrivingIndicator } from './AgentDrivingIndicator'

let root: Root
let container: HTMLDivElement
let push: ((snapshot: McpDrivingSnapshot) => void) | null

/** Makes `projectId` the active workspace, as main's push would. */
function ActiveWorkspace({ projectId }: { projectId: string | null }): null {
  useEffect(() => {
    useActiveWorkspaceStore.setState({ activeProjectId: projectId })
  }, [projectId])
  return null
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  push = null
  Object.assign(window, {
    desktopBridge: {
      onAgentDriving: (listener: (snapshot: McpDrivingSnapshot) => void) => {
        push = listener
        listener({ projectIds: [] })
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

function status(): HTMLElement | null {
  return container.querySelector('[role="status"]')
}

describe('AgentDrivingIndicator', () => {
  it('announces that an agent drives the browser', async () => {
    await act(async () => root.render(<AgentDrivingIndicator driving />))
    expect(status()?.textContent).toBe('Agent driving')
    expect(status()?.getAttribute('aria-label')).toBe("An agent is driving this project's browser")
  })

  it('renders nothing while no agent drives', async () => {
    await act(async () => root.render(<AgentDrivingIndicator driving={false} />))
    expect(container.innerHTML).toBe('')
  })
})

describe('ActiveProjectAgentDrivingIndicator', () => {
  it('shows only while the project on screen is driven', async () => {
    await act(async () =>
      root.render(
        <>
          <ActiveWorkspace projectId="p1" />
          <ActiveProjectAgentDrivingIndicator />
        </>
      )
    )
    expect(status()).toBeNull()
    await act(async () => push?.({ projectIds: ['p2'] }))
    expect(status()).toBeNull()
    await act(async () => push?.({ projectIds: ['p1', 'p2'] }))
    expect(status()).not.toBeNull()
    await act(async () =>
      root.render(
        <>
          <ActiveWorkspace projectId="p3" />
          <ActiveProjectAgentDrivingIndicator />
        </>
      )
    )
    expect(status()).toBeNull()
  })
})
