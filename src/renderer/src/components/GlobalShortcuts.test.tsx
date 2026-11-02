// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Project } from '@shared/contracts'
import { detachedPreviewState } from '@shared/contracts/preview'
import { useActiveWorkspaceStore } from '@renderer/activeWorkspaceStore'
import { usePreviewStore } from '@renderer/previewStore'
import { useProjectsStore } from '@renderer/projectsStore'
import { selectProjectRightPanel, useRightPanelStore } from '@renderer/rightPanelStore'
import { useTerminalStore } from '@renderer/terminalStore'
import { GlobalShortcuts } from './GlobalShortcuts'

const routerMocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  params: { projectId: 'project-1' } as { projectId?: string }
}))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => routerMocks.navigate,
  useParams: ({ select }: { select: (params: { projectId?: string }) => unknown }) =>
    select(routerMocks.params)
}))

type Action = ReturnType<typeof vi.fn<(projectId: string) => Promise<void>>>

let root: Root
let container: HTMLDivElement
let forward: ((raw: unknown) => void) | null
let actions: Record<'reload' | 'zoomIn' | 'zoomOut' | 'resetZoom' | 'openDevTools', Action>
let navigatePreview: ReturnType<typeof vi.fn<(projectId: string, url: string) => Promise<void>>>

function press(target: Element, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
  act(() => {
    target.dispatchEvent(event)
  })
  return event
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel')
  routerMocks.navigate.mockReset()
  routerMocks.params = { projectId: 'project-1' }
  useProjectsStore.setState({
    projects: [{ id: 'project-1' } as Project, { id: 'project-2' } as Project]
  })
  useActiveWorkspaceStore.setState({ activeProjectId: 'project-1', loaded: true })
  forward = null
  ;(window as { desktopBridge?: unknown }).desktopBridge = {
    onPreviewShortcut: (listener: (raw: unknown) => void) => {
      forward = listener
      return () => {
        if (forward === listener) forward = null
      }
    }
  }
  const action = (): Action => vi.fn(async () => undefined)
  actions = {
    reload: action(),
    zoomIn: action(),
    zoomOut: action(),
    resetZoom: action(),
    openDevTools: action()
  }
  navigatePreview = vi.fn(async () => undefined)
  usePreviewStore.setState({ projects: {}, navigatePreview, ...actions })
  document.body.innerHTML = `
    <div data-preview-chrome="project-1">
      <input data-preview-url-input aria-label="Address" value="http://localhost:5173/" />
      <button id="back">Back</button>
    </div>
    <div data-browser-webview="project-2"><button id="guest">guest</button></div>
    <button id="elsewhere">Elsewhere</button>
  `
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  act(() => root.render(<GlobalShortcuts />))
})

afterEach(() => {
  act(() => root.unmount())
  delete (window as { desktopBridge?: unknown }).desktopBridge
  useProjectsStore.setState({ projects: null })
  useActiveWorkspaceStore.setState({ activeProjectId: null, loaded: false })
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

function focus(selector: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(selector)
  if (!element) throw new Error(`missing ${selector}`)
  element.focus()
  return element
}

describe('GlobalShortcuts browser keys', () => {
  it('reloads the browser with mod+r from its URL bar, not the app', () => {
    const event = press(focus('#back'), { key: 'r', code: 'KeyR', metaKey: true })
    expect(event.defaultPrevented).toBe(true)
    expect(actions.reload).toHaveBeenCalledExactlyOnceWith('project-1')
  })

  it('leaves mod+r, mod+0 and the zoom keys alone outside the browser', () => {
    const target = focus('#elsewhere')
    for (const init of [
      { key: 'r', code: 'KeyR' },
      { key: '0', code: 'Digit0' },
      { key: '=', code: 'Equal' },
      { key: 'l', code: 'KeyL' }
    ]) {
      expect(press(target, { ...init, metaKey: true }).defaultPrevented).toBe(false)
    }
    expect(actions.reload).not.toHaveBeenCalled()
    expect(actions.resetZoom).not.toHaveBeenCalled()
    expect(actions.zoomIn).not.toHaveBeenCalled()
  })

  it('opens a failed URL again instead of reloading', () => {
    usePreviewStore.setState({
      projects: {
        'project-1': {
          state: {
            ...detachedPreviewState('project-1'),
            attached: true,
            failure: { url: 'http://localhost:5173/', code: -102, description: 'refused' }
          },
          error: null
        }
      }
    })
    press(focus('#back'), { key: 'r', code: 'KeyR', metaKey: true })
    expect(navigatePreview).toHaveBeenCalledExactlyOnceWith('project-1', 'http://localhost:5173/')
    expect(actions.reload).not.toHaveBeenCalled()
  })

  it('zooms, resets the zoom and opens DevTools from the browser chrome', () => {
    const target = focus('#back')
    press(target, { key: '=', code: 'Equal', metaKey: true })
    press(target, { key: '-', code: 'Minus', metaKey: true })
    press(target, { key: '0', code: 'Digit0', metaKey: true })
    press(target, { key: 'ˆ', code: 'KeyI', metaKey: true, altKey: true })
    expect(actions.zoomIn).toHaveBeenCalledExactlyOnceWith('project-1')
    expect(actions.zoomOut).toHaveBeenCalledExactlyOnceWith('project-1')
    expect(actions.resetZoom).toHaveBeenCalledExactlyOnceWith('project-1')
    expect(actions.openDevTools).toHaveBeenCalledExactlyOnceWith('project-1')
  })

  it('focuses and selects the URL bar with mod+l', () => {
    const input = document.querySelector<HTMLInputElement>('[data-preview-url-input]')
    const select = vi.spyOn(input as HTMLInputElement, 'select')
    press(focus('#back'), { key: 'l', code: 'KeyL', metaKey: true })
    expect(document.activeElement).toBe(input)
    expect(select).toHaveBeenCalled()
  })

  it('ignores held keys', () => {
    press(focus('#back'), { key: 'r', code: 'KeyR', metaKey: true, repeat: true })
    expect(actions.reload).not.toHaveBeenCalled()
  })
})

describe('GlobalShortcuts right panel', () => {
  const toggleKey = { key: '∫', code: 'KeyB', metaKey: true, altKey: true }

  function rerender(): void {
    act(() => root.render(<GlobalShortcuts />))
  }

  it("toggles the current project's panel with mod+alt+b", () => {
    const toggle = vi.fn()
    useRightPanelStore.setState({ toggle })
    expect(press(focus('#elsewhere'), toggleKey).defaultPrevented).toBe(true)
    expect(toggle).toHaveBeenCalledExactlyOnceWith('project-1')
  })

  it('leaves the chord alone off a project page or on a project not in the list', () => {
    const toggle = vi.fn()
    useRightPanelStore.setState({ toggle })
    routerMocks.params = {}
    rerender()
    expect(press(focus('#elsewhere'), toggleKey).defaultPrevented).toBe(false)
    routerMocks.params = { projectId: 'project-9' }
    rerender()
    expect(press(focus('#elsewhere'), toggleKey).defaultPrevented).toBe(false)
    act(() => forward?.({ projectId: 'project-9', command: 'rightPanel.toggle' }))
    expect(toggle).not.toHaveBeenCalled()
  })

  it('leaves the chord alone on a project that is not the active workspace', () => {
    const toggle = vi.fn()
    useRightPanelStore.setState({ toggle })
    routerMocks.params = { projectId: 'project-2' }
    rerender()
    expect(press(focus('#elsewhere'), toggleKey).defaultPrevented).toBe(false)
    expect(toggle).not.toHaveBeenCalled()
  })
})

describe('GlobalShortcuts terminal', () => {
  const terminalKey = { key: 'j', code: 'KeyJ', metaKey: true }

  beforeEach(() => {
    useRightPanelStore.setState({ byProjectId: {} })
    useTerminalStore.setState({ projects: {} })
  })

  function layout(): ReturnType<typeof selectProjectRightPanel> {
    return selectProjectRightPanel(useRightPanelStore.getState(), 'project-1')
  }

  it('opens the panel on the Terminal tab with mod+j, starting a first terminal', async () => {
    expect(press(focus('#elsewhere'), terminalKey).defaultPrevented).toBe(true)

    expect(layout()).toMatchObject({ isOpen: true, bottomTab: 'terminal', bottomCollapsed: false })
    await vi.waitFor(() =>
      expect(useTerminalStore.getState().projects['project-1']?.tabs).toHaveLength(1)
    )
  })

  it('hides the panel when it already shows the Terminal tab', () => {
    useRightPanelStore.getState().openBottomTab('project-1', 'terminal')

    press(focus('#elsewhere'), terminalKey)

    expect(layout()).toMatchObject({ isOpen: false, bottomTab: 'terminal' })
  })

  it('switches an open panel to the Terminal tab instead of hiding it', () => {
    useRightPanelStore.getState().openBottomTab('project-1', 'console')
    useRightPanelStore.getState().toggleBottomCollapsed('project-1')

    press(focus('#elsewhere'), terminalKey)

    expect(layout()).toMatchObject({ isOpen: true, bottomTab: 'terminal', bottomCollapsed: false })
  })

  it('does the same when a focused page forwards the chord', () => {
    act(() => forward?.({ projectId: 'project-2', command: 'terminal.toggle' }))
    expect(layout()).toMatchObject({ isOpen: true, bottomTab: 'terminal' })

    act(() => forward?.({ projectId: 'project-2', command: 'terminal.toggle' }))
    expect(layout().isOpen).toBe(false)
  })

  it('leaves the chord alone off a project page or on a project that is not the active one', () => {
    routerMocks.params = {}
    act(() => root.render(<GlobalShortcuts />))
    expect(press(focus('#elsewhere'), terminalKey).defaultPrevented).toBe(false)
    routerMocks.params = { projectId: 'project-2' }
    act(() => root.render(<GlobalShortcuts />))
    expect(press(focus('#elsewhere'), terminalKey).defaultPrevented).toBe(false)

    expect(useRightPanelStore.getState().byProjectId).toEqual({})
    expect(useTerminalStore.getState().projects).toEqual({})
  })
})

describe('GlobalShortcuts forwarded from a focused page', () => {
  function forwarded(command: string, projectId = 'project-2'): void {
    act(() => forward?.({ projectId, command }))
  }

  it('runs the browser commands on the project whose page sent them', () => {
    forwarded('preview.refresh')
    forwarded('preview.zoomIn')
    forwarded('preview.zoomOut')
    forwarded('preview.resetZoom')
    forwarded('preview.devtools')
    expect(actions.reload).toHaveBeenCalledExactlyOnceWith('project-2')
    expect(actions.zoomIn).toHaveBeenCalledExactlyOnceWith('project-2')
    expect(actions.zoomOut).toHaveBeenCalledExactlyOnceWith('project-2')
    expect(actions.resetZoom).toHaveBeenCalledExactlyOnceWith('project-2')
    expect(actions.openDevTools).toHaveBeenCalledExactlyOnceWith('project-2')
  })

  it('focuses the URL bar of the project whose page asked', () => {
    forwarded('preview.focusUrl', 'project-1')
    expect(document.activeElement).toBe(document.querySelector('[data-preview-url-input]'))
  })

  it('runs the app commands', () => {
    const palette = vi.fn()
    window.addEventListener('dbrowser:open-command-palette', palette)
    const toggle = vi.fn()
    const ensureTerminal = vi.fn()
    useRightPanelStore.setState({ toggle, byProjectId: {} })
    useTerminalStore.setState({ ensureTerminal })
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => undefined)
    const forwardHistory = vi.spyOn(window.history, 'forward').mockImplementation(() => undefined)

    forwarded('commandPalette.toggle')
    forwarded('rightPanel.toggle')
    forwarded('terminal.toggle')
    forwarded('settings.open')
    forwarded('navigation.back')
    forwarded('navigation.forward')

    expect(palette).toHaveBeenCalledTimes(1)
    expect(toggle).toHaveBeenCalledExactlyOnceWith('project-1')
    expect(ensureTerminal).toHaveBeenCalledExactlyOnceWith('project-1')
    expect(selectProjectRightPanel(useRightPanelStore.getState(), 'project-1').bottomTab).toBe(
      'terminal'
    )
    expect(routerMocks.navigate).toHaveBeenCalledExactlyOnceWith({ to: '/settings' })
    expect(back).toHaveBeenCalledTimes(1)
    expect(forwardHistory).toHaveBeenCalledTimes(1)
    window.removeEventListener('dbrowser:open-command-palette', palette)
  })

  it('ignores malformed pushes and stops listening when unmounted', () => {
    act(() => forward?.({ projectId: 'project-2', command: 'app.quit' }))
    expect(actions.reload).not.toHaveBeenCalled()
    act(() => root.unmount())
    expect(forward).toBeNull()
    root = createRoot(container)
  })
})
