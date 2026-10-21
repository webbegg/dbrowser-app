// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DesktopBridge } from '@shared/contracts'
import { toastManager } from '@renderer/components/ui/toast'
import { copyPreviewScreenshot } from './previewCommands'

type Copy = DesktopBridge['copyPreviewScreenshot']

let toast: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  toast = vi.spyOn(toastManager, 'add').mockReturnValue('toast-id')
})

afterEach(() => {
  vi.restoreAllMocks()
})

function bridge(copy: Copy): () => Partial<DesktopBridge> {
  return () => ({ copyPreviewScreenshot: copy })
}

describe('copyPreviewScreenshot', () => {
  it('asks main for the project and confirms the copy with its size', async () => {
    const copy = vi.fn<Copy>(async () => ({ ok: true, width: 1280, height: 720 }))
    await copyPreviewScreenshot('project-1', bridge(copy))
    expect(copy).toHaveBeenCalledWith({ projectId: 'project-1' })
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'success', title: 'Screenshot copied' })
    )
    expect(toast.mock.calls[0]?.[0]).toMatchObject({ description: '1280 × 720 pixels' })
  })

  it('shows why nothing was copied', async () => {
    await copyPreviewScreenshot(
      'project-1',
      bridge(async () => ({ ok: false, error: 'The page has not been drawn yet.' }))
    )
    expect(toast).toHaveBeenCalledWith({
      type: 'error',
      title: 'Could not copy a screenshot',
      description: 'The page has not been drawn yet.'
    })
  })

  it('reports a rejected call and a missing bridge', async () => {
    await copyPreviewScreenshot(
      'project-1',
      bridge(async () => {
        throw new Error('Invalid preview input')
      })
    )
    await copyPreviewScreenshot('project-1', () => undefined)
    expect(toast.mock.calls.map(([options]) => options.type)).toEqual(['error', 'error'])
  })
})
