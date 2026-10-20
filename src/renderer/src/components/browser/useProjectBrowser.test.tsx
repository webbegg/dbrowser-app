// @vitest-environment jsdom
import { act, useEffect } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { detachedPreviewState, type PreviewState } from '@shared/contracts/preview'
import { useBrowserSurfaceStore } from '@renderer/browser/browserSurfaceStore'
import { toastManager } from '@renderer/components/ui/toast'
import { usePreviewStore } from '@renderer/previewStore'
import { useProjectBrowser, type ProjectBrowser } from './useProjectBrowser'

vi.mock('@renderer/lib/env', () => ({ isElectron: true }))

const PROJECT = 'project-1'
const FAILED_URL = 'http://localhost:5173/'

type Action = ReturnType<typeof vi.fn<(projectId: string) => Promise<void>>>

let root: Root
let browser: ProjectBrowser
let navigatePreview: ReturnType<typeof vi.fn<(projectId: string, url: string) => Promise<void>>>
let reload: Action
let zoomIn: Action
let openDevTools: Action
let remount: ReturnType<typeof vi.fn<(projectId: string) => void>>
let toast: ReturnType<typeof vi.spyOn>

function Probe({ onRender }: { onRender: (value: ProjectBrowser) => void }): null {
  const value = useProjectBrowser(PROJECT)
  useEffect(() => onRender(value))
  return null
}

function setPage(overrides: Partial<PreviewState>): void {
  act(() => {
    usePreviewStore.setState({
      projects: {
        [PROJECT]: {
          state: { ...detachedPreviewState(PROJECT), attached: true, ...overrides },
          error: null
        }
      }
    })
  })
}

/** Lets a rejected action's handler run. */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  navigatePreview = vi.fn(async () => undefined)
  reload = vi.fn(async () => undefined)
  zoomIn = vi.fn(async () => undefined)
  openDevTools = vi.fn(async () => undefined)
  remount = vi.fn()
  usePreviewStore.setState({ projects: {}, navigatePreview, reload, zoomIn, openDevTools })
  useBrowserSurfaceStore.setState({ remount })
  toast = vi.spyOn(toastManager, 'add').mockReturnValue('toast')
  root = createRoot(document.createElement('div'))
  act(() =>
    root.render(
      <Probe
        onRender={(value) => {
          browser = value
        }}
      />
    )
  )
})

afterEach(() => {
  act(() => root.unmount())
  vi.restoreAllMocks()
})

describe('useProjectBrowser', () => {
  it('reloads a page that loaded', () => {
    setPage({ url: 'http://localhost:5173/app' })
    browser.retry()
    expect(reload).toHaveBeenCalledExactlyOnceWith(PROJECT)
    expect(navigatePreview).not.toHaveBeenCalled()
  })

  it('opens a failed URL again instead of reloading', () => {
    setPage({ url: 'about:blank', failure: { url: FAILED_URL, code: -102, description: 'x' } })
    browser.retry()
    expect(navigatePreview).toHaveBeenCalledExactlyOnceWith(PROJECT, FAILED_URL)
    expect(reload).not.toHaveBeenCalled()
  })

  it('reloads a crashed guest, and mounts a fresh one when the reload is refused', async () => {
    setPage({ url: FAILED_URL, crashed: true })
    browser.recoverCrash()
    await settle()
    expect(reload).toHaveBeenCalledExactlyOnceWith(PROJECT)
    expect(remount).not.toHaveBeenCalled()

    reload.mockRejectedValueOnce(new Error('The browser is not ready yet.'))
    browser.recoverCrash()
    await settle()
    expect(remount).toHaveBeenCalledExactlyOnceWith(PROJECT)
    expect(toast).not.toHaveBeenCalled()
  })

  it('mounts a fresh guest for a crash without a registered guest', () => {
    setPage({ attached: false, crashed: true })
    browser.recoverCrash()
    expect(remount).toHaveBeenCalledExactlyOnceWith(PROJECT)
    expect(reload).not.toHaveBeenCalled()
  })

  it('reports a refused action in a toast', async () => {
    setPage({ url: 'http://localhost:5173/app' })
    reload.mockRejectedValueOnce(new Error('The browser is not ready yet.'))
    browser.retry()
    await settle()
    expect(toast).toHaveBeenCalledExactlyOnceWith({
      type: 'error',
      title: 'Could not reload the page',
      description: 'The browser is not ready yet.'
    })

    navigatePreview.mockRejectedValueOnce(new Error('Only http and https pages can be opened.'))
    browser.open('http://localhost:3000/')
    await settle()
    expect(toast).toHaveBeenLastCalledWith({
      type: 'error',
      title: 'Could not open the page',
      description: 'Only http and https pages can be opened.'
    })
  })

  it('zooms and opens DevTools for the menu, reporting a refusal', async () => {
    setPage({ url: 'http://localhost:5173/app' })
    browser.zoomIn()
    browser.openDevTools()
    expect(zoomIn).toHaveBeenCalledExactlyOnceWith(PROJECT)
    expect(openDevTools).toHaveBeenCalledExactlyOnceWith(PROJECT)

    openDevTools.mockRejectedValueOnce(new Error('The browser is not ready yet.'))
    browser.openDevTools()
    await settle()
    expect(toast).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ title: 'Could not open DevTools' })
    )
  })
})
