// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { useWorkspacePageGate } from './useWorkspacePageGate'

const navigate = vi.hoisted(() => vi.fn(async () => undefined))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => navigate
}))

let root: Root
let container: HTMLDivElement
let requestSwitch: ReturnType<typeof vi.fn<(projectId: string | null) => Promise<boolean>>>
let shown: boolean[]

function Page({ projectId }: { projectId: string }): null {
  shown.push(useWorkspacePageGate(projectId, true))
  return null
}

function activate(activeProjectId: string | null): void {
  useActiveWorkspaceStore.setState({ activeProjectId, loaded: true })
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  navigate.mockClear()
  shown = []
  requestSwitch = vi.fn(async () => true)
  useActiveWorkspaceStore.setState({ activeProjectId: null, loaded: false, requestSwitch })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe('useWorkspacePageGate', () => {
  it("shows the active workspace's page without switching", async () => {
    activate('web')
    await act(async () => root.render(<Page projectId="web" />))

    expect(shown.at(-1)).toBe(true)
    expect(requestSwitch).not.toHaveBeenCalled()
  })

  it("switches to another project's page before showing it", async () => {
    activate('web')
    requestSwitch.mockImplementation(async (projectId) => {
      activate(projectId)
      return true
    })
    await act(async () => root.render(<Page projectId="api" />))

    expect(requestSwitch).toHaveBeenCalledExactlyOnceWith('api')
    expect(shown[0]).toBe(false)
    expect(shown.at(-1)).toBe(true)
    expect(navigate).not.toHaveBeenCalled()
  })

  it('goes back to the active workspace when the user stays', async () => {
    activate('web')
    requestSwitch.mockResolvedValue(false)
    await act(async () => root.render(<Page projectId="api" />))

    expect(shown.every((value) => !value)).toBe(true)
    expect(navigate).toHaveBeenCalledWith({
      to: '/projects/$projectId',
      params: { projectId: 'web' }
    })
  })

  it('goes home when the user stays and no workspace is active', async () => {
    activate(null)
    requestSwitch.mockResolvedValue(false)
    await act(async () => root.render(<Page projectId="api" />))

    expect(navigate).toHaveBeenCalledWith({ to: '/' })
  })

  it('waits for the active workspace to load before deciding', async () => {
    await act(async () => root.render(<Page projectId="api" />))

    expect(shown.at(-1)).toBe(false)
    expect(requestSwitch).not.toHaveBeenCalled()
  })

  it('follows the active workspace when it moves away from the page', async () => {
    activate('web')
    await act(async () => root.render(<Page projectId="web" />))
    await act(async () => activate('api'))

    expect(requestSwitch).not.toHaveBeenCalled()
    expect(navigate).toHaveBeenCalledWith({
      to: '/projects/$projectId',
      params: { projectId: 'api' }
    })
  })
})
