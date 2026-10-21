import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  MAX_SCREENSHOT_SIDE,
  ScreenshotSaveError,
  checkScreenshotPath,
  fullPageClip,
  pngSize,
  saveScreenshot
} from './screenshots'

/** A PNG signature and IHDR chunk for a `width` × `height` image (no pixel data). */
function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  const view = new DataView(bytes.buffer)
  view.setUint32(8, 13)
  bytes.set([0x49, 0x48, 0x44, 0x52], 12)
  view.setUint32(16, width)
  view.setUint32(20, height)
  return bytes
}

describe('pngSize', () => {
  it('reads the dimensions from the IHDR chunk', () => {
    expect(pngSize(pngHeader(1280, 720))).toEqual({ width: 1280, height: 720 })
  })

  it('refuses bytes that are not a PNG', () => {
    expect(pngSize(new Uint8Array(10))).toBeNull()
    expect(pngSize(new TextEncoder().encode('GIF89a not a png at all, really'))).toBeNull()
  })
})

describe('fullPageClip', () => {
  it('leaves a page within the cap whole', () => {
    expect(fullPageClip({ width: 1200, height: 5_000 })).toBeNull()
  })

  it('cuts a taller or wider page to the cap from the top left', () => {
    expect(fullPageClip({ width: 1200, height: 20_000 })).toEqual({
      x: 0,
      y: 0,
      width: 1200,
      height: MAX_SCREENSHOT_SIDE
    })
    expect(fullPageClip({ width: 9_000, height: 100 })).toEqual({
      x: 0,
      y: 0,
      width: MAX_SCREENSHOT_SIDE,
      height: 100
    })
  })
})

describe('saveScreenshot', () => {
  let base: string
  let root: string
  let outside: string
  const bytes = pngHeader(2, 2)

  beforeEach(async () => {
    base = await realpath(await mkdtemp(join(tmpdir(), 'dbrowser-screenshots-')))
    root = join(base, 'project')
    outside = join(base, 'outside')
    await mkdir(root)
    await mkdir(outside)
  })

  afterEach(async () => {
    await rm(base, { recursive: true, force: true })
  })

  const codeOf = async (run: Promise<unknown>): Promise<string> => {
    try {
      await run
    } catch (cause) {
      if (cause instanceof ScreenshotSaveError) return cause.code
      throw cause
    }
    return 'saved'
  }

  it('writes a relative path inside the project, creating folders', async () => {
    const saved = await saveScreenshot({ root, savePath: 'shots/home/page.png', bytes })
    expect(saved).toBe(join(root, 'shots/home/page.png'))
    expect(new Uint8Array(await readFile(saved))).toEqual(bytes)
  })

  it('accepts an absolute path inside the project', async () => {
    const target = join(root, 'a.png')
    expect(await saveScreenshot({ root, savePath: target, bytes })).toBe(target)
  })

  it('refuses paths that leave the project or are not PNG files', async () => {
    expect(await codeOf(saveScreenshot({ root, savePath: '../escape.png', bytes }))).toBe(
      'OUTSIDE_PROJECT'
    )
    expect(await codeOf(saveScreenshot({ root, savePath: 'a/../../escape.png', bytes }))).toBe(
      'OUTSIDE_PROJECT'
    )
    expect(await codeOf(saveScreenshot({ root, savePath: join(outside, 'x.png'), bytes }))).toBe(
      'OUTSIDE_PROJECT'
    )
    expect(await codeOf(saveScreenshot({ root, savePath: 'notes.txt', bytes }))).toBe(
      'INVALID_PATH'
    )
    expect(await codeOf(saveScreenshot({ root, savePath: ' ', bytes }))).toBe('INVALID_PATH')
    expect(await codeOf(saveScreenshot({ root, savePath: 'a\0.png', bytes }))).toBe('INVALID_PATH')
  })

  it('refuses a symlinked folder that leads out, without creating anything there', async () => {
    await symlink(outside, join(root, 'link'))
    expect(await codeOf(saveScreenshot({ root, savePath: 'link/deep/x.png', bytes }))).toBe(
      'OUTSIDE_PROJECT'
    )
    await expect(stat(join(outside, 'deep'))).rejects.toThrow()
  })

  it('follows a symlinked folder that stays inside the project', async () => {
    await mkdir(join(root, 'real'))
    await symlink(join(root, 'real'), join(root, 'alias'))
    const saved = await saveScreenshot({ root, savePath: 'alias/x.png', bytes })
    expect(saved).toBe(join(root, 'real/x.png'))
  })

  it('never overwrites silently', async () => {
    await writeFile(join(root, 'x.png'), 'old')
    expect(await codeOf(saveScreenshot({ root, savePath: 'x.png', bytes }))).toBe('EXISTS')
    expect(await readFile(join(root, 'x.png'), 'utf8')).toBe('old')
    await saveScreenshot({ root, savePath: 'x.png', bytes, overwrite: true })
    expect(new Uint8Array(await readFile(join(root, 'x.png')))).toEqual(bytes)
  })

  it('refuses to overwrite through a symlinked file', async () => {
    await writeFile(join(outside, 'target.png'), 'outside')
    await symlink(join(outside, 'target.png'), join(root, 'x.png'))
    expect(await codeOf(saveScreenshot({ root, savePath: 'x.png', bytes, overwrite: true }))).toBe(
      'OUTSIDE_PROJECT'
    )
    expect(await codeOf(saveScreenshot({ root, savePath: 'x.png', bytes }))).toBe('EXISTS')
    expect(await readFile(join(outside, 'target.png'), 'utf8')).toBe('outside')
  })

  it('checks a path before anything is captured, without creating anything', async () => {
    const ok = await checkScreenshotPath({ root, savePath: 'shots/new/page.png' })
    expect(ok).toBe(join(root, 'shots/new/page.png'))
    await expect(stat(join(root, 'shots'))).rejects.toThrow()
    expect(await codeOf(checkScreenshotPath({ root, savePath: '../escape.png' }))).toBe(
      'OUTSIDE_PROJECT'
    )
    expect(await codeOf(checkScreenshotPath({ root, savePath: 'notes.txt' }))).toBe('INVALID_PATH')
    await symlink(outside, join(root, 'link'))
    expect(await codeOf(checkScreenshotPath({ root, savePath: 'link/deep/x.png' }))).toBe(
      'OUTSIDE_PROJECT'
    )
    await writeFile(join(root, 'taken.png'), 'old')
    expect(await codeOf(checkScreenshotPath({ root, savePath: 'taken.png' }))).toBe('EXISTS')
    expect(
      await codeOf(checkScreenshotPath({ root, savePath: 'taken.png', overwrite: true }))
    ).toBe('saved')
    await mkdir(join(root, 'folder.png'))
    expect(
      await codeOf(checkScreenshotPath({ root, savePath: 'folder.png', overwrite: true }))
    ).toBe('INVALID_PATH')
  })

  it('reports a missing project folder', async () => {
    expect(
      await codeOf(saveScreenshot({ root: join(base, 'missing'), savePath: 'x.png', bytes }))
    ).toBe('PROJECT_NOT_FOUND')
  })
})
