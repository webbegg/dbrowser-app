// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
// @vitest-environment jsdom
// Ported from the upstream right-panel store tests. Upstream scopes the panel
// per thread and tracks many surfaces; dbrowser keeps one workspace-level panel
// with a single active surface kind, so the thread refs are dropped.
import { beforeEach, describe, expect, it } from 'vitest'

import {
  RIGHT_PANEL_STORAGE_KEY,
  selectActiveRightPanel,
  useRightPanelStore
} from './rightPanelStore'

beforeEach(() => {
  window.localStorage.clear()
  useRightPanelStore.setState({ isOpen: false, activeKind: null })
})

describe('rightPanelStore', () => {
  it('open sets the active panel', () => {
    useRightPanelStore.getState().open('preview')
    expect(selectActiveRightPanel(useRightPanelStore.getState())).toBe('preview')
  })

  it('opening a different kind activates the new one', () => {
    useRightPanelStore.getState().open('terminal')
    useRightPanelStore.getState().open('preview')
    expect(selectActiveRightPanel(useRightPanelStore.getState())).toBe('preview')
  })

  it('close hides the panel without clearing its selected surface', () => {
    useRightPanelStore.getState().open('terminal')
    useRightPanelStore.getState().close()
    expect(selectActiveRightPanel(useRightPanelStore.getState())).toBeNull()
    expect(useRightPanelStore.getState()).toMatchObject({ isOpen: false, activeKind: 'terminal' })
  })

  it('toggles empty panel visibility without creating a surface', () => {
    useRightPanelStore.getState().toggleVisibility()
    expect(useRightPanelStore.getState()).toMatchObject({ isOpen: true, activeKind: null })

    useRightPanelStore.getState().toggleVisibility()
    expect(useRightPanelStore.getState()).toMatchObject({ isOpen: false, activeKind: null })
  })

  it('toggle hides the panel without discarding the active surface', () => {
    useRightPanelStore.getState().toggle('pull-request')
    expect(selectActiveRightPanel(useRightPanelStore.getState())).toBe('pull-request')
    useRightPanelStore.getState().toggle('pull-request')
    expect(selectActiveRightPanel(useRightPanelStore.getState())).toBeNull()
    expect(useRightPanelStore.getState()).toMatchObject({
      isOpen: false,
      activeKind: 'pull-request'
    })
  })

  it('toggle to a different kind switches active', () => {
    useRightPanelStore.getState().toggle('preview')
    useRightPanelStore.getState().toggle('terminal')
    expect(selectActiveRightPanel(useRightPanelStore.getState())).toBe('terminal')
  })

  it('close on a never-opened panel is a no-op', () => {
    const before = useRightPanelStore.getState()
    useRightPanelStore.getState().close()
    expect(useRightPanelStore.getState()).toBe(before)
  })

  it('persists visibility and surface under a dbrowser storage key', () => {
    useRightPanelStore.getState().open('terminal')
    expect(RIGHT_PANEL_STORAGE_KEY.startsWith('dbrowser:')).toBe(true)
    const stored = JSON.parse(window.localStorage.getItem(RIGHT_PANEL_STORAGE_KEY) ?? 'null')
    expect(stored?.state).toEqual({ isOpen: true, activeKind: 'terminal' })
  })
})
