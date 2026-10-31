// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { useProjectsStore } from '@renderer/projectsStore'
import { EnvironmentPage } from './environment'

vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (options: unknown) => options
}))

// The section reads the workspace's environment through the bridge; the page
// only decides which workspace it shows. Each mount counts as one load.
const sectionMounts = vi.hoisted(() => ({ ids: [] as string[] }))
vi.mock('@renderer/components/projectEnv/EnvironmentSection', async () => {
  const { useEffect } = await import('react')
  return {
    EnvironmentSection: ({ projectId }: { projectId: string }) => {
      useEffect(() => {
        sectionMounts.ids.push(projectId)
      }, [])
      return <div data-testid="environment-section">{projectId}</div>
    }
  }
})

function project(id: string, title: string): Project {
  return {
    id,
    title,
    workspaceRoot: `/code/${id}`,
    createdAt: '2026-01-01T00:00:00.000Z',
    lastOpenedAt: '2026-01-01T00:00:00.000Z'
  }
}

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  sectionMounts.ids = []
  useProjectsStore.setState({ projects: [project('web', 'Web shop'), project('api', 'API')] })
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

function heading(): string | null | undefined {
  return container.querySelector('h1')?.textContent
}

function section(): string | null | undefined {
  return container.querySelector('[data-testid="environment-section"]')?.textContent
}

describe('EnvironmentPage', () => {
  it("shows the active workspace's environment, titled with its name", () => {
    useActiveWorkspaceStore.setState({ activeProjectId: 'web', loaded: true })
    act(() => root.render(<EnvironmentPage />))
    expect(heading()).toBe('Environment · Web shop')
    expect(section()).toBe('web')
  })

  it('reloads the environment when the workspace switches', () => {
    useActiveWorkspaceStore.setState({ activeProjectId: 'web', loaded: true })
    act(() => root.render(<EnvironmentPage />))
    act(() => useActiveWorkspaceStore.setState({ activeProjectId: 'api' }))
    expect(heading()).toBe('Environment · API')
    expect(section()).toBe('api')
    expect(sectionMounts.ids).toEqual(['web', 'api'])
  })

  it('says to open a workspace when none is active', () => {
    useActiveWorkspaceStore.setState({ activeProjectId: null, loaded: true })
    act(() => root.render(<EnvironmentPage />))
    expect(heading()).toBe('Environment')
    expect(section()).toBeUndefined()
    expect(container.textContent).toContain('Open a workspace to see its environment.')
  })

  it('shows neither the section nor the message before the active workspace is read', () => {
    act(() => root.render(<EnvironmentPage />))
    expect(heading()).toBe('Environment')
    expect(section()).toBeUndefined()
    expect(container.textContent).not.toContain('Open a workspace')
  })
})
