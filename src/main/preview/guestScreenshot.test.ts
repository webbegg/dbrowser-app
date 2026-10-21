import { describe, expect, it, vi } from 'vitest'

import { createScreenshotCopier, type CapturedImage } from './guestScreenshot'

function image(width: number, height: number): CapturedImage {
  return { isEmpty: () => width === 0 || height === 0, getSize: () => ({ width, height }) }
}

interface Setup {
  readonly copy: ReturnType<typeof createScreenshotCopier<CapturedImage>>
  readonly capturePage: ReturnType<typeof vi.fn<() => Promise<CapturedImage>>>
  readonly writeImage: ReturnType<typeof vi.fn<(image: CapturedImage) => Promise<void>>>
  readonly sleep: ReturnType<typeof vi.fn<(ms: number) => Promise<void>>>
}

function setup(captures: Array<CapturedImage | Error>, guest = true): Setup {
  const capturePage = vi.fn(async () => {
    const next = captures.shift() ?? image(0, 0)
    if (next instanceof Error) throw next
    return next
  })
  const writeImage = vi.fn<(image: CapturedImage) => Promise<void>>(async () => undefined)
  const sleep = vi.fn<(ms: number) => Promise<void>>(async () => undefined)
  const copy = createScreenshotCopier({
    guestFor: (projectId) => (guest && projectId === 'project-1' ? { capturePage } : null),
    writeImage,
    sleep
  })
  return { copy, capturePage, writeImage, sleep }
}

describe('createScreenshotCopier', () => {
  it('copies the captured page and reports its size', async () => {
    const { copy, writeImage, capturePage } = setup([image(800, 600)])
    await expect(copy('project-1')).resolves.toEqual({ ok: true, width: 800, height: 600 })
    expect(capturePage).toHaveBeenCalledTimes(1)
    expect(writeImage).toHaveBeenCalledTimes(1)
  })

  it('captures again when the page comes back empty or the capture fails', async () => {
    const { copy, writeImage, capturePage, sleep } = setup([
      image(0, 0),
      new Error('Failed to capture'),
      image(640, 480)
    ])
    await expect(copy('project-1')).resolves.toEqual({ ok: true, width: 640, height: 480 })
    expect(capturePage).toHaveBeenCalledTimes(3)
    expect(sleep).toHaveBeenCalledTimes(2)
    expect(writeImage.mock.calls[0]?.[0].getSize()).toEqual({ width: 640, height: 480 })
  })

  it('gives up after three empty captures without touching the clipboard', async () => {
    const { copy, writeImage, capturePage } = setup([image(0, 0), image(0, 0), image(0, 0)])
    const result = await copy('project-1')
    expect(result).toMatchObject({ ok: false })
    expect(capturePage).toHaveBeenCalledTimes(3)
    expect(writeImage).not.toHaveBeenCalled()
  })

  it('reports a clipboard failure without capturing again', async () => {
    const { copy, writeImage, capturePage } = setup([image(800, 600)])
    writeImage.mockRejectedValueOnce(new Error('denied'))
    await expect(copy('project-1')).resolves.toEqual({
      ok: false,
      error: 'Could not write to the clipboard: denied'
    })
    expect(capturePage).toHaveBeenCalledTimes(1)
  })

  it('fails without a browser', async () => {
    const { copy, capturePage } = setup([], false)
    await expect(copy('project-1')).resolves.toMatchObject({ ok: false })
    expect(capturePage).not.toHaveBeenCalled()
  })
})
