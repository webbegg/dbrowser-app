// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
// @vitest-environment jsdom
// Ported from the upstream right-panel store tests. Upstream scopes the panel
// per thread and tracks many surfaces; dbrowser scopes a fixed layout per
// project, so the surface ordering tests are dropped.
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts'
import { useProjectsStore } from './projectsStore'
import {
  LEGACY_RIGHT_PANEL_STORAGE_KEYS,
  RIGHT_PANEL_STORAGE_KEY,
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

const DEFAULT_LAYOUT = {
  isOpen: false,
  fileTab: 'changes',
  bottomTab: 'run',
  bottomHeight: 280,
  bottomCollapsed: false,
  changesView: 'list'
}

describe('rightPanelStore', () => {
  it('remembers each project apart', () => {
    useRightPanelStore.getState().toggle('project-1')
    useRightPanelStore.getState().toggle('project-2')
    useRightPanelStore.getState().toggle('project-1')
    const state = useRightPanelStore.getState()
    expect(selectProjectRightPanel(state, 'project-1').isOpen).toBe(false)
    expect(selectProjectRightPanel(state, 'project-2').isOpen).toBe(true)
  })

  it('close hides the panel and keeps its layout', () => {
    useRightPanelStore.getState().openBottomTab('project-1', 'console')
    useRightPanelStore.getState().close('project-1')
    expect(selectProjectRightPanel(useRightPanelStore.getState(), 'project-1')).toEqual({
      ...DEFAULT_LAYOUT,
      bottomTab: 'console'
    })
  })

  it('close on a never-opened panel is a no-op', () => {
    const before = useRightPanelStore.getState()
    useRightPanelStore.getState().close('project-1')
    expect(useRightPanelStore.getState()).toBe(before)
  })

  it('persists each project layout under a new storage key', () => {
    const store = useRightPanelStore.getState()
    store.toggle('project-1')
    store.selectFileTab('project-1', 'checks')
    store.selectBottomTab('project-1', 'network')
    store.setBottomHeight('project-1', 320)
    store.toggleBottomCollapsed('project-1')
    store.setChangesView('project-1', 'tree')
    expect(RIGHT_PANEL_STORAGE_KEY).toBe('dbrowser:right-panel-state:v3')
    const stored = JSON.parse(window.localStorage.getItem(RIGHT_PANEL_STORAGE_KEY) ?? 'null')
    expect(stored).toEqual({
      state: {
        byProjectId: {
          'project-1': {
            isOpen: true,
            fileTab: 'checks',
            bottomTab: 'network',
            bottomHeight: 320,
            bottomCollapsed: true,
            changesView: 'tree'
          }
        }
      },
      version: 3
    })
  })

  it('remembers the width per project, clamped, in the same v3 payload', () => {
    const store = useRightPanelStore.getState()
    store.setWidth('project-1', 500)
    store.setWidth('project-2', 5000)
    store.toggle('project-3')
    const state = useRightPanelStore.getState()
    expect(selectProjectRightPanel(state, 'project-1').width).toBe(500)
    expect(selectProjectRightPanel(state, 'project-2').width).toBe(640)
    expect(selectProjectRightPanel(state, 'project-3').width).toBeUndefined()
    const stored = JSON.parse(window.localStorage.getItem(RIGHT_PANEL_STORAGE_KEY) ?? 'null')
    expect(stored.version).toBe(3)
    expect(stored.state.byProjectId['project-1']).toEqual({
      ...DEFAULT_LAYOUT,
      width: 500
    })
    expect(stored.state.byProjectId['project-3']).not.toHaveProperty('width')
  })

  it("drops a removed project's panel", () => {
    useProjectsStore.setState({ projects: [project('project-1'), project('project-2')] })
    useRightPanelStore.getState().toggle('project-1')
    useRightPanelStore.getState().toggle('project-2')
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

  it('reads back each project layout', async () => {
    const stored = {
      isOpen: true,
      fileTab: 'review',
      bottomTab: 'console',
      bottomHeight: 240,
      bottomCollapsed: true,
      changesView: 'tree'
    }
    window.localStorage.setItem(
      RIGHT_PANEL_STORAGE_KEY,
      JSON.stringify({ state: { byProjectId: { 'project-1': stored } }, version: 3 })
    )
    const fresh = await loadFreshStore()
    expect(fresh.useRightPanelStore.getState().byProjectId).toEqual({ 'project-1': stored })
  })

  it('reads a v3 layout saved without a width, and one saved with a width', async () => {
    const old = { ...DEFAULT_LAYOUT, isOpen: true }
    window.localStorage.setItem(
      RIGHT_PANEL_STORAGE_KEY,
      JSON.stringify({
        state: { byProjectId: { 'project-1': old, 'project-2': { ...old, width: 480 } } },
        version: 3
      })
    )
    const fresh = await loadFreshStore()
    const state = fresh.useRightPanelStore.getState()
    expect(state.byProjectId['project-1']).toEqual(old)
    expect(state.byProjectId['project-2']).toEqual({ ...old, width: 480 })
  })

  it('reads a layout saved before the list/tree toggle as the list', async () => {
    const beforeToggle = Object.fromEntries(
      Object.entries({ ...DEFAULT_LAYOUT, isOpen: true }).filter(([key]) => key !== 'changesView')
    )
    window.localStorage.setItem(
      RIGHT_PANEL_STORAGE_KEY,
      JSON.stringify({ state: { byProjectId: { 'project-1': beforeToggle } }, version: 3 })
    )
    const fresh = await loadFreshStore()
    expect(fresh.useRightPanelStore.getState().byProjectId).toEqual({
      'project-1': { ...DEFAULT_LAYOUT, isOpen: true }
    })
  })

  it('discards the payloads of the older panels and their storage entries', async () => {
    const [v1Key, v2Key] = LEGACY_RIGHT_PANEL_STORAGE_KEYS
    window.localStorage.setItem(
      v1Key,
      JSON.stringify({ state: { isOpen: true, activeKind: 'preview' }, version: 1 })
    )
    window.localStorage.setItem(
      v2Key,
      JSON.stringify({
        state: { byProjectId: { 'project-1': { isOpen: true, activeKind: 'console' } } },
        version: 2
      })
    )
    const fresh = await loadFreshStore()
    expect(fresh.useRightPanelStore.getState().byProjectId).toEqual({})
    expect(fresh.selectProjectRightPanel(fresh.useRightPanelStore.getState(), 'project-1')).toEqual(
      DEFAULT_LAYOUT
    )
    expect(window.localStorage.getItem(v1Key)).toBeNull()
    expect(window.localStorage.getItem(v2Key)).toBeNull()
  })

  it('reads an old-shaped entry under the new key as the defaults', async () => {
    window.localStorage.setItem(
      RIGHT_PANEL_STORAGE_KEY,
      JSON.stringify({
        state: { byProjectId: { 'project-1': { isOpen: true, activeKind: 'devServer' } } },
        version: 2
      })
    )
    const fresh = await loadFreshStore()
    expect(fresh.useRightPanelStore.getState().byProjectId).toEqual({})
  })
})
