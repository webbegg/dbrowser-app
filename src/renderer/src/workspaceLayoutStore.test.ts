// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useAgentPanelStore } from './agentPanelStore'
import { selectProjectRightPanel, useRightPanelStore } from './rightPanelStore'
import { showTerminals, toggleTerminals } from './rightPanelTerminals'
import { useTerminalStore } from './terminalStore'
import {
  isPanelHiddenForSpace,
  maxRenderableWidth,
  readWorkspaceFit,
  useWorkspaceLayoutStore
} from './workspaceLayoutStore'

const initialAgentState = useAgentPanelStore.getState()
const initialTerminalState = useTerminalStore.getState()

function setWindowWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width })
}

function front(): string | null {
  return useWorkspaceLayoutStore.getState().front
}

function rightOpen(): boolean {
  return selectProjectRightPanel(useRightPanelStore.getState(), 'web').isOpen
}

beforeEach(() => {
  window.localStorage.clear()
  setWindowWidth(1024)
  useRightPanelStore.setState({ byProjectId: {} })
  useAgentPanelStore.setState(initialAgentState, true)
  useTerminalStore.setState({ ...initialTerminalState, ensureTerminal: vi.fn() })
  // The right panel is mounted for the web project's page.
  useWorkspaceLayoutStore.setState({ front: null, rightProjectId: 'web' })
})

afterEach(() => {
  useTerminalStore.setState(initialTerminalState, true)
  setWindowWidth(1024)
})

describe('front tracking', () => {
  it('starts with no panel in front, and closing never brings one forward', () => {
    expect(front()).toBeNull()
    useRightPanelStore.getState().close('web')
    useAgentPanelStore.getState().hide()
    expect(front()).toBeNull()
  })

  it('puts the right panel in front on every way of opening it', () => {
    const open: Array<[string, () => void]> = [
      ['toggle', () => useRightPanelStore.getState().toggle('web')],
      ['openBottomTab', () => useRightPanelStore.getState().openBottomTab('web', 'console')],
      ['showTerminals', () => showTerminals('web')],
      ['toggleTerminals', () => toggleTerminals('web')]
    ]
    for (const [name, action] of open) {
      useRightPanelStore.setState({ byProjectId: {} })
      useWorkspaceLayoutStore.setState({ front: 'agent' })
      action()
      expect(front(), name).toBe('right')
      expect(rightOpen(), name).toBe(true)
    }
  })

  it('puts the agent in front on every way of opening it', () => {
    const open: Array<[string, () => void]> = [
      ['toggle', () => useAgentPanelStore.getState().toggle('web')],
      ['show', () => useAgentPanelStore.getState().show('web')],
      ['sendPrompt', () => useAgentPanelStore.getState().sendPrompt('web', 'review')]
    ]
    for (const [name, action] of open) {
      useAgentPanelStore.setState(initialAgentState, true)
      useWorkspaceLayoutStore.setState({ front: 'right' })
      action()
      expect(front(), name).toBe('agent')
      expect(useAgentPanelStore.getState().openFor, name).toBe('web')
    }
  })

  it('moves the front back to the panel opened last', () => {
    useRightPanelStore.getState().toggle('web')
    useAgentPanelStore.getState().show('web')
    expect(front()).toBe('agent')
    useRightPanelStore.getState().openBottomTab('web', 'network')
    expect(front()).toBe('right')
    // The panel is already shown; asking for it again still brings it forward.
    useAgentPanelStore.getState().show('web')
    expect(front()).toBe('agent')
  })
})

describe('the fit for the open panels', () => {
  it('shows the panel opened last and hides the earlier one on a narrow window', () => {
    setWindowWidth(1100)
    useRightPanelStore.getState().toggle('web')
    useAgentPanelStore.getState().show('web')
    expect(readWorkspaceFit('web')).toEqual({ agentWidth: 420, rightWidth: null })
    expect(isPanelHiddenForSpace('right', 'web')).toBe(true)
    expect(isPanelHiddenForSpace('agent', 'web')).toBe(false)
    // The hidden panel keeps its stored open state.
    expect(rightOpen()).toBe(true)
  })

  it('brings the hidden panel back when the window grows', () => {
    setWindowWidth(1100)
    useRightPanelStore.getState().toggle('web')
    useAgentPanelStore.getState().show('web')
    setWindowWidth(1440)
    expect(readWorkspaceFit('web')).toEqual({ agentWidth: 420, rightWidth: 352 })
    expect(isPanelHiddenForSpace('right', 'web')).toBe(false)
  })

  it('does not count a right panel that is not mounted for the project', () => {
    setWindowWidth(1100)
    useRightPanelStore.getState().toggle('web')
    useAgentPanelStore.getState().show('web')
    useWorkspaceLayoutStore.setState({ rightProjectId: null })
    expect(readWorkspaceFit('web')).toEqual({ agentWidth: 420, rightWidth: null })
    expect(isPanelHiddenForSpace('right', 'web')).toBe(false)
  })

  it('leaves the stored widths alone when the fit shrinks a panel', () => {
    setWindowWidth(1280)
    useRightPanelStore.getState().toggle('web')
    useAgentPanelStore.getState().show('web')
    // The right panel never shrinks below its 352px default, so the agent gives way.
    expect(readWorkspaceFit('web')).toEqual({ agentWidth: 372, rightWidth: 352 })
    expect(useAgentPanelStore.getState().width).toBe(420)
    expect(selectProjectRightPanel(useRightPanelStore.getState(), 'web').width).toBeUndefined()
  })

  it('tells how wide a panel can grow before the browser drops under its minimum', () => {
    setWindowWidth(1280)
    useRightPanelStore.getState().toggle('web')
    useAgentPanelStore.getState().show('web')
    // 724 free; the other panel keeps its minimum (right 352, agent 280).
    expect(maxRenderableWidth('right', 'web')).toBe(444)
    expect(maxRenderableWidth('agent', 'web')).toBe(372)
    setWindowWidth(1920)
    expect(maxRenderableWidth('right', 'web')).toBe(640)
    expect(maxRenderableWidth('agent', 'web')).toBe(900)
  })
})

describe('toggling a panel hidden for space', () => {
  beforeEach(() => {
    setWindowWidth(1100)
  })

  it('brings a hidden right panel to the front instead of closing it', () => {
    useRightPanelStore.getState().toggle('web')
    useAgentPanelStore.getState().show('web')
    expect(isPanelHiddenForSpace('right', 'web')).toBe(true)

    useRightPanelStore.getState().toggle('web')

    expect(rightOpen()).toBe(true)
    expect(front()).toBe('right')
    expect(readWorkspaceFit('web')).toEqual({ agentWidth: null, rightWidth: 352 })
    // The agent keeps its stored open state, and is the hidden one now.
    expect(useAgentPanelStore.getState().openFor).toBe('web')
  })

  it('brings a hidden agent to the front instead of hiding it', () => {
    useAgentPanelStore.getState().show('web')
    useRightPanelStore.getState().toggle('web')
    expect(isPanelHiddenForSpace('agent', 'web')).toBe(true)

    useAgentPanelStore.getState().toggle('web')

    expect(useAgentPanelStore.getState().openFor).toBe('web')
    expect(front()).toBe('agent')
    expect(readWorkspaceFit('web')).toEqual({ agentWidth: 420, rightWidth: null })
  })

  it('closes a visible panel as before', () => {
    useAgentPanelStore.getState().show('web')
    useRightPanelStore.getState().toggle('web')
    useRightPanelStore.getState().toggle('web')
    expect(rightOpen()).toBe(false)

    useAgentPanelStore.getState().toggle('web')
    expect(useAgentPanelStore.getState().openFor).toBeNull()
  })

  it('brings a hidden right panel forward from the terminal toggle too', () => {
    showTerminals('web')
    useAgentPanelStore.getState().show('web')
    expect(isPanelHiddenForSpace('right', 'web')).toBe(true)

    toggleTerminals('web')

    expect(rightOpen()).toBe(true)
    expect(front()).toBe('right')
    expect(isPanelHiddenForSpace('right', 'web')).toBe(false)

    toggleTerminals('web')
    expect(rightOpen()).toBe(false)
  })
})
