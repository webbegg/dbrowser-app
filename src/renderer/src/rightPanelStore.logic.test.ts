import { describe, expect, it } from 'vitest'

import {
  clampBottomPanelHeight,
  CLOSED_RIGHT_PANEL,
  closeRightPanel,
  decodePersistedRightPanel,
  DEFAULT_BOTTOM_PANEL_HEIGHT,
  forgetRightPanelProject,
  isRightPanelBottomTabShown,
  MIN_BOTTOM_PANEL_HEIGHT,
  MIN_FILE_AREA_HEIGHT,
  openRightPanelBottomTab,
  projectRightPanel,
  RIGHT_PANEL_BOTTOM_TABS,
  RIGHT_PANEL_FILE_TABS,
  rightPanelProjectId,
  selectRightPanelBottomTab,
  selectRightPanelFileTab,
  setRightPanelBottomHeight,
  setRightPanelChangesView,
  toggleRightPanel,
  toggleRightPanelBottomCollapsed,
  type ProjectRightPanel,
  type RightPanelByProject
} from './rightPanelStore.logic'

const NONE: RightPanelByProject = {}

function layout(overrides: Partial<ProjectRightPanel> = {}): ProjectRightPanel {
  return { ...CLOSED_RIGHT_PANEL, ...overrides }
}

describe('projectRightPanel', () => {
  it('starts closed on the Changes file tab and the Run bottom tab, expanded', () => {
    expect(RIGHT_PANEL_FILE_TABS).toEqual(['allFiles', 'changes', 'checks', 'review'])
    expect(RIGHT_PANEL_BOTTOM_TABS).toEqual(['run', 'terminal', 'console', 'network'])
    expect(projectRightPanel(NONE, 'project-1')).toEqual({
      isOpen: false,
      fileTab: 'changes',
      bottomTab: 'run',
      bottomHeight: DEFAULT_BOTTOM_PANEL_HEIGHT,
      bottomCollapsed: false,
      changesView: 'list'
    })
  })
})

describe('toggleRightPanel', () => {
  it('opens a project on its last layout and leaves the others as they are', () => {
    const before: RightPanelByProject = {
      'project-1': layout({ fileTab: 'checks', bottomTab: 'console' }),
      'project-2': layout({ isOpen: true })
    }
    expect(toggleRightPanel(before, 'project-1')).toEqual({
      'project-1': layout({ isOpen: true, fileTab: 'checks', bottomTab: 'console' }),
      'project-2': layout({ isOpen: true })
    })
  })

  it('closes an open project, keeping its layout', () => {
    const before: RightPanelByProject = { 'project-1': layout({ isOpen: true, bottomHeight: 300 }) }
    expect(toggleRightPanel(before, 'project-1')).toEqual({
      'project-1': layout({ bottomHeight: 300 })
    })
  })
})

describe('closeRightPanel', () => {
  it('hides the panel and keeps its layout for the next open', () => {
    const before: RightPanelByProject = { 'project-1': layout({ isOpen: true, fileTab: 'review' }) }
    expect(closeRightPanel(before, 'project-1')).toEqual({
      'project-1': layout({ fileTab: 'review' })
    })
  })

  it('is a no-op for a closed or unknown project', () => {
    const before: RightPanelByProject = { 'project-1': layout() }
    expect(closeRightPanel(before, 'project-1')).toBe(before)
    expect(closeRightPanel(before, 'project-2')).toBe(before)
  })
})

describe('openRightPanelBottomTab', () => {
  it('shows the panel on that bottom tab, expanding a collapsed bottom panel', () => {
    const before: RightPanelByProject = {
      'project-1': layout({ fileTab: 'checks', bottomCollapsed: true })
    }
    expect(openRightPanelBottomTab(before, 'project-1', 'network')).toEqual({
      'project-1': layout({ isOpen: true, fileTab: 'checks', bottomTab: 'network' })
    })
  })

  it('returns the same map when the panel already shows that tab', () => {
    const before: RightPanelByProject = { 'project-1': layout({ isOpen: true }) }
    expect(openRightPanelBottomTab(before, 'project-1', 'run')).toBe(before)
  })
})

describe('isRightPanelBottomTabShown', () => {
  it('is true only while the panel is open on that tab, expanded', () => {
    const shown = layout({ isOpen: true, bottomTab: 'terminal' })
    expect(isRightPanelBottomTabShown(shown, 'terminal')).toBe(true)
    expect(isRightPanelBottomTabShown(shown, 'run')).toBe(false)
    expect(isRightPanelBottomTabShown({ ...shown, isOpen: false }, 'terminal')).toBe(false)
    expect(isRightPanelBottomTabShown({ ...shown, bottomCollapsed: true }, 'terminal')).toBe(false)
  })
})

describe('selectRightPanelFileTab', () => {
  it('switches the file tab only', () => {
    const before: RightPanelByProject = { 'project-1': layout({ isOpen: true }) }
    expect(selectRightPanelFileTab(before, 'project-1', 'allFiles')).toEqual({
      'project-1': layout({ isOpen: true, fileTab: 'allFiles' })
    })
  })
})

describe('setRightPanelChangesView', () => {
  it("switches the project's Changes between the list and the tree only", () => {
    const before: RightPanelByProject = {
      'project-1': layout({ isOpen: true }),
      'project-2': layout()
    }
    const tree = setRightPanelChangesView(before, 'project-1', 'tree')
    expect(tree).toEqual({
      'project-1': layout({ isOpen: true, changesView: 'tree' }),
      'project-2': layout()
    })
    expect(setRightPanelChangesView(tree, 'project-1', 'tree')).toBe(tree)
    expect(setRightPanelChangesView(tree, 'project-1', 'list')).toEqual(before)
  })
})

describe('selectRightPanelBottomTab', () => {
  it('switches the bottom tab and expands a collapsed bottom panel', () => {
    const before: RightPanelByProject = {
      'project-1': layout({ isOpen: true, bottomCollapsed: true })
    }
    expect(selectRightPanelBottomTab(before, 'project-1', 'console')).toEqual({
      'project-1': layout({ isOpen: true, bottomTab: 'console' })
    })
  })
})

describe('toggleRightPanelBottomCollapsed', () => {
  it('collapses the bottom panel to its tab row, then expands it back', () => {
    const open: RightPanelByProject = { 'project-1': layout({ isOpen: true }) }
    const collapsed = toggleRightPanelBottomCollapsed(open, 'project-1')
    expect(collapsed['project-1']?.bottomCollapsed).toBe(true)
    expect(toggleRightPanelBottomCollapsed(collapsed, 'project-1')).toEqual(open)
  })
})

describe('setRightPanelBottomHeight', () => {
  it('saves the split as a whole number of pixels', () => {
    expect(setRightPanelBottomHeight(NONE, 'project-1', 312.6)).toEqual({
      'project-1': layout({ bottomHeight: 313 })
    })
  })

  it('ignores a height that is not a positive number', () => {
    const before: RightPanelByProject = { 'project-1': layout() }
    expect(setRightPanelBottomHeight(before, 'project-1', Number.NaN)).toBe(before)
    expect(setRightPanelBottomHeight(before, 'project-1', -4)).toBe(before)
  })
})

describe('clampBottomPanelHeight', () => {
  it('keeps the bottom panel and the file area at their minimum heights', () => {
    expect(clampBottomPanelHeight(10, 800)).toBe(MIN_BOTTOM_PANEL_HEIGHT)
    expect(clampBottomPanelHeight(5_000, 800)).toBe(800 - MIN_FILE_AREA_HEIGHT)
    expect(clampBottomPanelHeight(300, 800)).toBe(300)
  })

  it('falls back to the default for a broken height and never goes below the minimum', () => {
    expect(clampBottomPanelHeight(Number.NaN, 800)).toBe(DEFAULT_BOTTOM_PANEL_HEIGHT)
    expect(clampBottomPanelHeight(300, 100)).toBe(MIN_BOTTOM_PANEL_HEIGHT)
  })
})

describe('forgetRightPanelProject', () => {
  it("drops a removed project's state", () => {
    const before: RightPanelByProject = {
      'project-1': layout({ isOpen: true }),
      'project-2': layout()
    }
    expect(forgetRightPanelProject(before, 'project-1')).toEqual({ 'project-2': layout() })
  })

  it('returns the same map for a project it never held', () => {
    expect(forgetRightPanelProject(NONE, 'project-1')).toBe(NONE)
  })
})

describe('decodePersistedRightPanel', () => {
  it('keeps well-formed project layouts', () => {
    const stored = layout({
      isOpen: true,
      fileTab: 'review',
      bottomTab: 'network',
      bottomHeight: 222,
      bottomCollapsed: true,
      changesView: 'tree'
    })
    expect(decodePersistedRightPanel({ byProjectId: { 'project-1': stored } })).toEqual({
      'project-1': stored
    })
  })

  it('reads unknown tabs, broken sizes and unknown fields as the defaults', () => {
    expect(
      decodePersistedRightPanel({
        byProjectId: {
          'project-1': {
            isOpen: 'yes',
            fileTab: 'diff',
            bottomTab: 'shell',
            bottomHeight: 'tall',
            bottomCollapsed: 1,
            changesView: 'grid',
            width: 300
          }
        },
        extra: true
      })
    ).toEqual({ 'project-1': layout() })
  })

  it('drops entries that are not objects and payloads of another shape', () => {
    expect(
      decodePersistedRightPanel({ byProjectId: { 'project-1': null, 'project-2': 'open' } })
    ).toEqual({})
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
