import { describe, expect, it } from 'vitest'

import {
  closeRightPanel,
  decodePersistedRightPanel,
  DEFAULT_RIGHT_PANEL_KIND,
  forgetRightPanelProject,
  projectRightPanel,
  RIGHT_PANEL_KINDS,
  rightPanelProjectId,
  toggleRightPanel,
  type RightPanelByProject
} from './rightPanelStore.logic'

const NONE: RightPanelByProject = {}

describe('projectRightPanel', () => {
  it('starts closed on the Dev server tab, the first kind, then the Console and the Network', () => {
    expect(RIGHT_PANEL_KINDS).toEqual(['devServer', 'console', 'network'])
    expect(DEFAULT_RIGHT_PANEL_KIND).toBe('devServer')
    expect(projectRightPanel(NONE, 'project-1')).toEqual({ isOpen: false, activeKind: 'devServer' })
  })
})

describe('closeRightPanel', () => {
  it('hides the panel and keeps its tab for the next open', () => {
    const before: RightPanelByProject = { 'project-1': { isOpen: true, activeKind: 'devServer' } }
    expect(closeRightPanel(before, 'project-1')).toEqual({
      'project-1': { isOpen: false, activeKind: 'devServer' }
    })
  })

  it('is a no-op for a closed or unknown project', () => {
    const before: RightPanelByProject = {
      'project-1': { isOpen: false, activeKind: 'devServer' }
    }
    expect(closeRightPanel(before, 'project-1')).toBe(before)
    expect(closeRightPanel(before, 'project-2')).toBe(before)
  })
})

describe('toggleRightPanel', () => {
  it('opens a project on its last tab, the Dev server tab at first', () => {
    expect(toggleRightPanel(NONE, 'project-1')).toEqual({
      'project-1': { isOpen: true, activeKind: 'devServer' }
    })
  })

  it('closes an open project and leaves the others as they are', () => {
    const before: RightPanelByProject = {
      'project-1': { isOpen: true, activeKind: 'devServer' },
      'project-2': { isOpen: true, activeKind: 'devServer' }
    }
    expect(toggleRightPanel(before, 'project-1')).toEqual({
      'project-1': { isOpen: false, activeKind: 'devServer' },
      'project-2': { isOpen: true, activeKind: 'devServer' }
    })
  })
})

describe('forgetRightPanelProject', () => {
  it("drops a removed project's state", () => {
    const before: RightPanelByProject = {
      'project-1': { isOpen: true, activeKind: 'devServer' },
      'project-2': { isOpen: false, activeKind: 'devServer' }
    }
    expect(forgetRightPanelProject(before, 'project-1')).toEqual({
      'project-2': { isOpen: false, activeKind: 'devServer' }
    })
  })

  it('returns the same map for a project it never held', () => {
    expect(forgetRightPanelProject(NONE, 'project-1')).toBe(NONE)
  })
})

describe('decodePersistedRightPanel', () => {
  it('keeps well-formed project entries', () => {
    expect(
      decodePersistedRightPanel({
        byProjectId: { 'project-1': { isOpen: true, activeKind: 'devServer' } }
      })
    ).toEqual({ 'project-1': { isOpen: true, activeKind: 'devServer' } })
  })

  it('restores the Console tab a project was left on', () => {
    expect(
      decodePersistedRightPanel({
        byProjectId: { 'project-1': { isOpen: false, activeKind: 'console' } }
      })
    ).toEqual({ 'project-1': { isOpen: false, activeKind: 'console' } })
  })

  it('restores the Network tab a project was left on', () => {
    expect(
      decodePersistedRightPanel({
        byProjectId: { 'project-1': { isOpen: true, activeKind: 'network' } }
      })
    ).toEqual({ 'project-1': { isOpen: true, activeKind: 'network' } })
  })

  it('drops unknown fields and reads a removed kind (Environment included) as the default tab', () => {
    expect(
      decodePersistedRightPanel({
        byProjectId: {
          'project-1': { isOpen: true, activeKind: 'environment', width: 300 },
          'project-2': { isOpen: 'yes', activeKind: 'preview' }
        },
        extra: true
      })
    ).toEqual({
      'project-1': { isOpen: true, activeKind: 'devServer' },
      'project-2': { isOpen: false, activeKind: 'devServer' }
    })
  })

  it('drops entries that are not objects and payloads of another shape', () => {
    expect(
      decodePersistedRightPanel({ byProjectId: { 'project-1': null, 'project-2': 'open' } })
    ).toEqual({})
    // The v1 payload: one global panel, no project.
    expect(decodePersistedRightPanel({ isOpen: true, activeKind: 'terminal' })).toEqual({})
    expect(decodePersistedRightPanel({ byProjectId: [] })).toEqual({})
    expect(decodePersistedRightPanel(null)).toEqual({})
    expect(decodePersistedRightPanel('state')).toEqual({})
  })
})

describe('rightPanelProjectId', () => {
  const projects = [{ id: 'project-1' }, { id: 'project-2' }]

  it('answers the routed project when it is in the list and the active workspace', () => {
    expect(rightPanelProjectId('project-2', projects, 'project-2')).toBe('project-2')
  })

  it('answers null off a project page, for an unknown project, or before the list loads', () => {
    expect(rightPanelProjectId(null, projects, 'project-1')).toBeNull()
    expect(rightPanelProjectId('project-9', projects, 'project-9')).toBeNull()
    expect(rightPanelProjectId('project-1', null, 'project-1')).toBeNull()
  })

  it('answers null for a project that is not the active workspace', () => {
    expect(rightPanelProjectId('project-2', projects, 'project-1')).toBeNull()
    expect(rightPanelProjectId('project-2', projects, null)).toBeNull()
  })
})
