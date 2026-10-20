import { describe, expect, it } from 'vitest'

import {
  closeRightPanel,
  decodePersistedRightPanel,
  DEFAULT_RIGHT_PANEL_KIND,
  forgetRightPanelProject,
  openRightPanel,
  projectRightPanel,
  rightPanelProjectId,
  toggleRightPanel,
  type RightPanelByProject
} from './rightPanelStore.logic'

const NONE: RightPanelByProject = {}

describe('projectRightPanel', () => {
  it('starts closed on the default tab for a project never opened', () => {
    expect(projectRightPanel(NONE, 'project-1')).toEqual({
      isOpen: false,
      activeKind: DEFAULT_RIGHT_PANEL_KIND
    })
    expect(DEFAULT_RIGHT_PANEL_KIND).toBe('environment')
  })
})

describe('openRightPanel', () => {
  it('opens one project on the given tab without touching the others', () => {
    const before: RightPanelByProject = {
      'project-2': { isOpen: true, activeKind: 'environment' }
    }
    const after = openRightPanel(before, 'project-1', 'environment')
    expect(after).toEqual({
      'project-1': { isOpen: true, activeKind: 'environment' },
      'project-2': { isOpen: true, activeKind: 'environment' }
    })
    expect(before['project-1']).toBeUndefined()
  })

  it('returns the same map when the project already shows that tab', () => {
    const before: RightPanelByProject = { 'project-1': { isOpen: true, activeKind: 'environment' } }
    expect(openRightPanel(before, 'project-1', 'environment')).toBe(before)
  })
})

describe('closeRightPanel', () => {
  it('hides the panel and keeps its tab for the next open', () => {
    const before: RightPanelByProject = { 'project-1': { isOpen: true, activeKind: 'environment' } }
    expect(closeRightPanel(before, 'project-1')).toEqual({
      'project-1': { isOpen: false, activeKind: 'environment' }
    })
  })

  it('is a no-op for a closed or unknown project', () => {
    const before: RightPanelByProject = {
      'project-1': { isOpen: false, activeKind: 'environment' }
    }
    expect(closeRightPanel(before, 'project-1')).toBe(before)
    expect(closeRightPanel(before, 'project-2')).toBe(before)
  })
})

describe('toggleRightPanel', () => {
  it('opens a project on its last tab, defaulting to the first kind', () => {
    expect(toggleRightPanel(NONE, 'project-1')).toEqual({
      'project-1': { isOpen: true, activeKind: 'environment' }
    })
  })

  it('closes an open project and leaves the others as they are', () => {
    const before: RightPanelByProject = {
      'project-1': { isOpen: true, activeKind: 'environment' },
      'project-2': { isOpen: true, activeKind: 'environment' }
    }
    expect(toggleRightPanel(before, 'project-1')).toEqual({
      'project-1': { isOpen: false, activeKind: 'environment' },
      'project-2': { isOpen: true, activeKind: 'environment' }
    })
  })
})

describe('forgetRightPanelProject', () => {
  it("drops a removed project's state", () => {
    const before: RightPanelByProject = {
      'project-1': { isOpen: true, activeKind: 'environment' },
      'project-2': { isOpen: false, activeKind: 'environment' }
    }
    expect(forgetRightPanelProject(before, 'project-1')).toEqual({
      'project-2': { isOpen: false, activeKind: 'environment' }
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
        byProjectId: { 'project-1': { isOpen: true, activeKind: 'environment' } }
      })
    ).toEqual({ 'project-1': { isOpen: true, activeKind: 'environment' } })
  })

  it('drops unknown fields and falls back to the default tab for an unknown kind', () => {
    expect(
      decodePersistedRightPanel({
        byProjectId: {
          'project-1': { isOpen: true, activeKind: 'preview', width: 300 },
          'project-2': { isOpen: 'yes', activeKind: 'environment' }
        },
        extra: true
      })
    ).toEqual({
      'project-1': { isOpen: true, activeKind: 'environment' },
      'project-2': { isOpen: false, activeKind: 'environment' }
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

  it('answers the routed project when it is in the list', () => {
    expect(rightPanelProjectId('project-2', projects)).toBe('project-2')
  })

  it('answers null off a project page, for an unknown project, or before the list loads', () => {
    expect(rightPanelProjectId(null, projects)).toBeNull()
    expect(rightPanelProjectId('project-9', projects)).toBeNull()
    expect(rightPanelProjectId('project-1', null)).toBeNull()
  })
})
