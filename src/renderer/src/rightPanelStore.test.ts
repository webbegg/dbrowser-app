// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
// @vitest-environment jsdom
// Ported from the upstream right-panel store tests. Upstream scopes the panel
// per thread and tracks many surfaces; dbrowser scopes it per project with
// one tab per kind, so the surface ordering tests are dropped.
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts'
import { useProjectsStore } from './projectsStore'
import {
  LEGACY_RIGHT_PANEL_STORAGE_KEY,
  RIGHT_PANEL_STORAGE_KEY,
  selectActiveRightPanel,
  selectProjectRightPanel,
  useRightPanelStore
} from './rightPanelStore'

beforeEach(() => {
  window.localStorage.clear()
  useRightPanelStore.setState({ byProjectId: {} })
})

function project(id: string): Project {
  return { id } as Project
}

describe('rightPanelStore', () => {
  it('opens a project on a tab', () => {
    useRightPanelStore.getState().open('project-1', 'environment')
    expect(selectActiveRightPanel(useRightPanelStore.getState(), 'project-1')).toBe('environment')
    expect(selectActiveRightPanel(useRightPanelStore.getState(), 'project-2')).toBeNull()
  })

  it('remembers each project apart', () => {
    useRightPanelStore.getState().toggle('project-1')
    useRightPanelStore.getState().toggle('project-2')
    useRightPanelStore.getState().toggle('project-1')
    const state = useRightPanelStore.getState()
    expect(selectProjectRightPanel(state, 'project-1').isOpen).toBe(false)
    expect(selectProjectRightPanel(state, 'project-2').isOpen).toBe(true)
  })

  it('close hides the panel without clearing its tab', () => {
    useRightPanelStore.getState().open('project-1', 'environment')
    useRightPanelStore.getState().close('project-1')
    expect(selectActiveRightPanel(useRightPanelStore.getState(), 'project-1')).toBeNull()
    expect(selectProjectRightPanel(useRightPanelStore.getState(), 'project-1')).toEqual({
      isOpen: false,
      activeKind: 'environment'
    })
  })

  it('has no active panel off a project page', () => {
    useRightPanelStore.getState().open('project-1', 'environment')
    expect(selectActiveRightPanel(useRightPanelStore.getState(), null)).toBeNull()
  })

  it('close on a never-opened panel is a no-op', () => {
    const before = useRightPanelStore.getState()
    useRightPanelStore.getState().close('project-1')
    expect(useRightPanelStore.getState()).toBe(before)
  })

  it('persists each project under a new dbrowser storage key', () => {
    useRightPanelStore.getState().open('project-1', 'environment')
    expect(RIGHT_PANEL_STORAGE_KEY).toBe('dbrowser:right-panel-state:v2')
    const stored = JSON.parse(window.localStorage.getItem(RIGHT_PANEL_STORAGE_KEY) ?? 'null')
    expect(stored).toEqual({
      state: { byProjectId: { 'project-1': { isOpen: true, activeKind: 'environment' } } },
      version: 2
    })
  })

  it("drops a removed project's panel", () => {
    useProjectsStore.setState({ projects: [project('project-1'), project('project-2')] })
    useRightPanelStore.getState().open('project-1', 'environment')
    useRightPanelStore.getState().open('project-2', 'environment')
    useProjectsStore.setState({ projects: [project('project-2')] })
    expect(Object.keys(useRightPanelStore.getState().byProjectId)).toEqual(['project-2'])
    useProjectsStore.setState({ projects: null })
  })
})

describe('rightPanelStore rehydration', () => {
  async function loadFreshStore(): Promise<typeof import('./rightPanelStore')> {
    vi.resetModules()
    return import('./rightPanelStore')
  }

  it('reads back the decoded per-project state', async () => {
    window.localStorage.setItem(
      RIGHT_PANEL_STORAGE_KEY,
      JSON.stringify({
        state: {
          byProjectId: {
            'project-1': { isOpen: true, activeKind: 'environment', stale: 1 },
            'project-2': { isOpen: true, activeKind: 'terminal' }
          }
        },
        version: 2
      })
    )
    const fresh = await loadFreshStore()
    expect(fresh.useRightPanelStore.getState().byProjectId).toEqual({
      'project-1': { isOpen: true, activeKind: 'environment' },
      'project-2': { isOpen: true, activeKind: 'environment' }
    })
  })

  it('discards the global v1 payload and its storage entry', async () => {
    window.localStorage.setItem(
      LEGACY_RIGHT_PANEL_STORAGE_KEY,
      JSON.stringify({ state: { isOpen: true, activeKind: 'preview' }, version: 1 })
    )
    const fresh = await loadFreshStore()
    expect(fresh.useRightPanelStore.getState().byProjectId).toEqual({})
    expect(window.localStorage.getItem(LEGACY_RIGHT_PANEL_STORAGE_KEY)).toBeNull()
  })

  it('discards a payload stored by an older version under the new key', async () => {
    window.localStorage.setItem(
      RIGHT_PANEL_STORAGE_KEY,
      JSON.stringify({
        state: { byProjectId: { 'project-1': { isOpen: true, activeKind: 'environment' } } },
        version: 1
      })
    )
    const fresh = await loadFreshStore()
    expect(fresh.useRightPanelStore.getState().byProjectId).toEqual({})
  })
})
