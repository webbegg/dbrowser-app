// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DevServerState } from '@shared/contracts/devServer'
import { detachedPreviewState, type PreviewState } from '@shared/contracts/preview'
import { useDevServerStore } from '@renderer/devServerStore'
import { EMPTY_DEV_SERVER } from '@renderer/devServerStore.logic'
import { usePreviewStore } from '@renderer/previewStore'
import { useDevServerAutoLoad } from './useDevServerAutoLoad'

const PROJECT = 'project-1'
const DEV_URL = 'http://localhost:5173/'

let root: Root
let container: HTMLDivElement
let navigate: ReturnType<typeof vi.fn<(projectId: string, url: string) => Promise<void>>>

function Probe(): null {
  useDevServerAutoLoad(PROJECT)
  return null
}

function setPage(overrides: Partial<PreviewState>): void {
  act(() => {
    usePreviewStore.setState({
      projects: {
        [PROJECT]: {
          state: {
            ...detachedPreviewState(PROJECT),
            attached: true,
            url: 'about:blank',
            ...overrides
          },
          error: null
        }
      }
    })
  })
}

function setDevServer(state: DevServerState): void {
  act(() => {
    useDevServerStore.setState({ projects: { [PROJECT]: { ...EMPTY_DEV_SERVER, state } } })
  })
}

/** Lets a rejected navigation's handler run. */
async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
  })
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  navigate = vi.fn(async () => undefined)
  usePreviewStore.setState({ projects: {}, navigatePreview: navigate })
  useDevServerStore.setState({ projects: {} })
  container = document.createElement('div')
  root = createRoot(container)
  act(() => root.render(<Probe />))
})

afterEach(() => {
  act(() => root.unmount())
  vi.restoreAllMocks()
})

describe('useDevServerAutoLoad', () => {
  it('loads the dev server URL into an empty guest once per run', () => {
    setPage({})
    setDevServer({ status: 'running', url: DEV_URL })
    expect(navigate).toHaveBeenCalledExactlyOnceWith(PROJECT, DEV_URL)

    setPage({ url: DEV_URL, loading: true })
    setPage({ url: 'about:blank' })
    expect(navigate).toHaveBeenCalledTimes(1)
  })

  it('retries after a rejected navigation on the next state change', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    navigate.mockRejectedValueOnce(new Error('The browser is not ready yet.'))
    setPage({})
    setDevServer({ status: 'running', url: DEV_URL })
    await settle()
    expect(navigate).toHaveBeenCalledTimes(1)

    setPage({ url: '' })
    expect(navigate).toHaveBeenCalledTimes(2)
    expect(navigate).toHaveBeenLastCalledWith(PROJECT, DEV_URL)
  })

  it('handles the next run after the dev server stopped', () => {
    setPage({})
    setDevServer({ status: 'running', url: DEV_URL })
    setPage({ url: 'about:blank', failure: { url: `${DEV_URL}a`, code: -102, description: '' } })
    setDevServer({ status: 'stopped', exitCode: 0 })
    setDevServer({ status: 'running', url: DEV_URL })
    expect(navigate).toHaveBeenCalledTimes(2)
    expect(navigate).toHaveBeenLastCalledWith(PROJECT, `${DEV_URL}a`)
  })

  it('loads again into a fresh guest after the old one went away', () => {
    setPage({})
    setDevServer({ status: 'running', url: DEV_URL })
    setPage({ url: DEV_URL })
    setPage({ attached: false, url: '' })
    setPage({ url: 'about:blank' })
    expect(navigate).toHaveBeenCalledTimes(2)
    expect(navigate).toHaveBeenLastCalledWith(PROJECT, DEV_URL)
  })

  it('waits for a registered guest', () => {
    setDevServer({ status: 'running', url: DEV_URL })
    setPage({ attached: false, url: '' })
    expect(navigate).not.toHaveBeenCalled()
  })
})
