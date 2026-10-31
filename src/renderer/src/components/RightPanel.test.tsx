// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts'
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
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  useProjectsStore.setState({ projects: null })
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

  it('opens as an empty shell: no tabs and no Environment', () => {
    useRightPanelStore.getState().toggle('project-1')
    act(() => root.render(<RightPanel />))
    expect(panel()).not.toBeNull()
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(0)
    expect(container.querySelector('[data-right-panel-surface-content]')?.textContent).toBe('')
    expect(container.textContent).not.toContain('Environment')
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
      activeKind: null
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
