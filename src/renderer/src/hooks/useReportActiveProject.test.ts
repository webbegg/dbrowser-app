// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useReportActiveProject } from './useReportActiveProject'

let root: Root
let container: HTMLDivElement
let reportActiveProject: ReturnType<typeof vi.fn>

function Probe({ projectId }: { projectId: string | null }): null {
  useReportActiveProject(projectId)
  return null
}

async function render(projectId: string | null): Promise<void> {
  await act(async () => root.render(createElement(Probe, { projectId })))
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  reportActiveProject = vi.fn()
  Object.assign(window, { desktopBridge: { reportActiveProject } })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(window, 'desktopBridge')
})

describe('useReportActiveProject', () => {
  it('reports the active project on mount and on every change', async () => {
    await render('project-1')
    await render('project-1')
    await render('project-2')
    await render(null)
    expect(reportActiveProject.mock.calls).toEqual([['project-1'], ['project-2'], [null]])
  })

  it('does nothing without the desktop bridge', async () => {
    Reflect.deleteProperty(window, 'desktopBridge')
    await expect(render('project-1')).resolves.toBeUndefined()
  })
})
