// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { useDevServerStore } from '@renderer/devServerStore'
import { EMPTY_DEV_SERVER, type DevServerInfo } from '@renderer/devServerStore.logic'
import { useProjectsStore } from '@renderer/projectsStore'
import { selectProjectRightPanel, useRightPanelStore } from '@renderer/rightPanelStore'
import { RightPanel, RightPanelToggle } from './RightPanel'

const routerMocks = vi.hoisted(() => ({
  params: { projectId: 'project-1' } as { projectId?: string }
}))

vi.mock('@tanstack/react-router', () => ({
  useParams: ({ select }: { select: (params: { projectId?: string }) => unknown }) =>
    select(routerMocks.params)
}))

// xterm needs a real layout; the view only has to show which session it attaches to.
vi.mock('./terminal/TerminalView', () => ({
  TerminalView: ({ tab }: { tab: { terminalId: string; title: string } }) => (
    <div data-terminal-view={tab.terminalId}>{tab.title}</div>
  )
}))

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.localStorage.clear()
  routerMocks.params = { projectId: 'project-1' }
  useProjectsStore.setState({
    projects: [{ id: 'project-1' } as Project, { id: 'project-2' } as Project]
  })
  useRightPanelStore.setState({ byProjectId: {} })
  useActiveWorkspaceStore.setState({ activeProjectId: 'project-1', loaded: true })
  useDevServerStore.setState({ projects: {} })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  useProjectsStore.setState({ projects: null })
  useActiveWorkspaceStore.setState({ activeProjectId: null, loaded: false })
})

function panel(): HTMLElement | null {
  return container.querySelector('[data-right-panel]')
}

describe('RightPanel', () => {
  it('shows nothing while the project has its panel closed', () => {
    useRightPanelStore.getState().toggle('project-2')
    act(() => root.render(<RightPanel />))
    expect(panel()).toBeNull()
  })

  it('opens on the Dev server tab, the Console and the Network after it, with no Environment', () => {
    useRightPanelStore.getState().toggle('project-1')
    act(() => root.render(<RightPanel />))
    const tabs = container.querySelectorAll('[role="tab"]')
    expect([...tabs].map((tab) => tab.textContent)).toEqual(['Dev server', 'Console', 'Network'])
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true')
    expect(container.textContent).not.toContain('Environment')
  })

  it("shows the project's console on the Console tab", () => {
    useRightPanelStore.getState().open('project-1', 'console')
    act(() => root.render(<RightPanel />))
    const tabs = container.querySelectorAll('[role="tab"]')
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('true')
    expect(container.textContent).toContain('The browser is not open')
  })

  it("shows the project's requests on the Network tab", () => {
    useRightPanelStore.getState().open('project-1', 'network')
    act(() => root.render(<RightPanel />))
    const tabs = container.querySelectorAll('[role="tab"]')
    expect(tabs[2]?.getAttribute('aria-selected')).toBe('true')
    expect(container.textContent).toContain('requests its pages make')
  })

  it("shows the dev server's output once it ran, re-attached for each run", () => {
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
    useRightPanelStore.getState().open('project-1', 'devServer')
    act(() => root.render(<RightPanel />))
    expect(container.querySelector('[data-terminal-view="dev-1"]')).not.toBeNull()
    expect(container.textContent).toContain('Starting…')
  })

  it('explains the empty output before the dev server ran', () => {
    useDevServerStore.setState({
      projects: {
        'project-1': { ...EMPTY_DEV_SERVER, info: { terminalId: 'dev-1' } as DevServerInfo }
      }
    })
    useRightPanelStore.getState().open('project-1', 'devServer')
    act(() => root.render(<RightPanel />))
    expect(container.querySelector('[data-terminal-view]')).toBeNull()
    expect(container.textContent).toContain('No dev server output yet')
  })

  it('has no panel off a project page or for a project that is not in the list', () => {
    useRightPanelStore.getState().toggle('project-1')
    routerMocks.params = {}
    act(() => root.render(<RightPanel />))
    expect(panel()).toBeNull()

    useRightPanelStore.getState().toggle('project-9')
    routerMocks.params = { projectId: 'project-9' }
    act(() => root.render(<RightPanel key="missing" />))
    expect(panel()).toBeNull()
  })

  it('has no panel for a project that is not the active workspace', () => {
    useRightPanelStore.getState().toggle('project-2')
    routerMocks.params = { projectId: 'project-2' }
    act(() => root.render(<RightPanel />))
    expect(panel()).toBeNull()

    act(() => useActiveWorkspaceStore.setState({ activeProjectId: 'project-2' }))
    expect(panel()).not.toBeNull()
  })
})

describe('RightPanelToggle', () => {
  function toggleButton(): HTMLButtonElement {
    const button = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Toggle right panel"]'
    )
    if (!button) throw new Error('missing toggle')
    return button
  }

  it("toggles the given project's panel, opening on its last tab", () => {
    act(() => root.render(<RightPanelToggle projectId="project-1" />))
    expect(toggleButton().getAttribute('aria-pressed')).toBe('false')

    act(() => toggleButton().click())
    expect(selectProjectRightPanel(useRightPanelStore.getState(), 'project-1')).toEqual({
      isOpen: true,
      activeKind: 'devServer'
    })
    expect(toggleButton().getAttribute('aria-pressed')).toBe('true')

    act(() => toggleButton().click())
    expect(selectProjectRightPanel(useRightPanelStore.getState(), 'project-1').isOpen).toBe(false)
    expect(selectProjectRightPanel(useRightPanelStore.getState(), 'project-2').isOpen).toBe(false)
  })

  it('is disabled on a page without a project', () => {
    act(() => root.render(<RightPanelToggle projectId={null} />))
    expect(toggleButton().disabled).toBe(true)
    act(() => toggleButton().click())
    expect(useRightPanelStore.getState().byProjectId).toEqual({})
  })
})
