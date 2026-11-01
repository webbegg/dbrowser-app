import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createConsoleBuffer, type ConsoleBuffer } from '../preview/consoleBuffer'
import { registerCaptureTools } from './captureTools'
import { MAX_INLINE_SCREENSHOT_BYTES, MAX_SCREENSHOT_SIDE } from './screenshots'
import { createToolHarness, resultText, type ToolHarness } from './toolTestHarness'

function png(width: number, height: number, length = 33): Buffer {
  const bytes = Buffer.alloc(length)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0)
  bytes.writeUInt32BE(13, 8)
  bytes.write('IHDR', 12, 'latin1')
  bytes.writeUInt32BE(width, 16)
  bytes.writeUInt32BE(height, 20)
  return bytes
}

interface FakeCapturePage {
  readonly screenshot: ReturnType<typeof vi.fn>
  readonly elementScreenshot: ReturnType<typeof vi.fn>
  readonly locatorKeys: string[]
  pageSize: { width: number; height: number }
}

interface Setup {
  readonly harness: ToolHarness
  readonly page: FakeCapturePage
  readonly buffer: ConsoleBuffer
}

let root: string

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'dbrowser-capture-tools-')))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function setup(options: { projectRoot?: string | null } = {}): Setup {
  const page: FakeCapturePage = {
    screenshot: vi.fn(async () => png(800, 600)),
    elementScreenshot: vi.fn(async () => png(120, 40)),
    locatorKeys: [],
    pageSize: { width: 800, height: 3_000 }
  }
  const fakePage = {
    screenshot: page.screenshot,
    locator: (selector: string) => {
      page.locatorKeys.push(`selector:${selector}`)
      return { screenshot: page.elementScreenshot }
    },
    getByRef: (ref: string) => {
      page.locatorKeys.push(`ref:${ref}`)
      return { screenshot: page.elementScreenshot }
    },
    evaluate: async () => page.pageSize,
    url: () => 'http://127.0.0.1:5173/'
  }
  const buffer = createConsoleBuffer({ capacity: 5 })
  const harness = createToolHarness()
  registerCaptureTools(harness.server, {
    openProjectIds: () => ['project-1'],
    activeWorkspace: async () => ({ projectId: 'project-1', title: 'web' }),
    sessions: {
      run: (async (_projectId: string, action: (page: Page) => Promise<unknown>) =>
        action(fakePage as unknown as Page)) as never
    },
    projectRoot: async () => (options.projectRoot === undefined ? root : options.projectRoot),
    consoles: {
      read: (_projectId, readOptions) => buffer.read(readOptions),
      clear: (_projectId, clearOptions) => buffer.clear(clearOptions),
      newestSeq: () => buffer.newestSeq()
    }
  })
  return { harness, page, buffer }
}

function imageOf(result: Awaited<ReturnType<ToolHarness['call']>>): string | undefined {
  const image = result.content.find((item) => item.type === 'image')
  return image?.type === 'image' ? image.data : undefined
}

describe('preview_screenshot', () => {
  it('returns the viewport as an inline PNG with its size', async () => {
    const { harness, page } = setup()
    const result = await harness.call('preview_screenshot')
    expect(result.isError).toBeUndefined()
    expect(imageOf(result)).toBe(png(800, 600).toString('base64'))
    expect(result.content.find((item) => item.type === 'image')).toMatchObject({
      mimeType: 'image/png'
    })
    expect(resultText(result)).toMatch(/800×600/)
    expect(page.screenshot).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'png', scale: 'css', fullPage: false })
    )
  })

  it('takes a full page, cut to the size cap', async () => {
    const { harness, page } = setup()
    await harness.call('preview_screenshot', { fullPage: true })
    expect(page.screenshot).toHaveBeenLastCalledWith(
      expect.objectContaining({ fullPage: true, clip: undefined })
    )
    page.pageSize = { width: 800, height: 20_000 }
    const result = await harness.call('preview_screenshot', { fullPage: true })
    expect(page.screenshot).toHaveBeenLastCalledWith(
      expect.objectContaining({
        fullPage: true,
        clip: { x: 0, y: 0, width: 800, height: MAX_SCREENSHOT_SIDE }
      })
    )
    expect(resultText(result)).toMatch(/cut to/)
  })

  it('takes one element by ref or selector', async () => {
    const { harness, page } = setup()
    const result = await harness.call('preview_screenshot', { ref: 'e3' })
    expect(resultText(result)).toMatch(/ref e3.*120×40/)
    await harness.call('preview_screenshot', { selector: '#card' })
    expect(page.locatorKeys).toEqual(['ref:e3', 'selector:#card'])
    expect(page.screenshot).not.toHaveBeenCalled()
  })

  it('refuses two targets, or a target with fullPage', async () => {
    const { harness } = setup()
    expect((await harness.call('preview_screenshot', { ref: 'e3', selector: '#a' })).isError).toBe(
      true
    )
    const both = await harness.call('preview_screenshot', { ref: 'e3', fullPage: true })
    expect(both.isError).toBe(true)
    expect(resultText(both)).toMatch(/fullPage/)
  })

  it('saves inside the project and refuses paths outside it', async () => {
    const { harness } = setup()
    const saved = await harness.call('preview_screenshot', { savePath: 'shots/home.png' })
    expect(saved.isError).toBeUndefined()
    expect(resultText(saved)).toContain(join(root, 'shots/home.png'))
    expect(await readFile(join(root, 'shots/home.png'))).toEqual(png(800, 600))

    const escaped = await harness.call('preview_screenshot', { savePath: '../home.png' })
    expect(escaped.isError).toBe(true)
    expect(resultText(escaped)).toMatch(/inside the project/)

    const again = await harness.call('preview_screenshot', { savePath: 'shots/home.png' })
    expect(again.isError).toBe(true)
    expect(resultText(again)).toMatch(/overwrite: true/)
    const replaced = await harness.call('preview_screenshot', {
      savePath: 'shots/home.png',
      overwrite: true
    })
    expect(replaced.isError).toBeUndefined()
  })

  it('refuses a bad savePath before taking the screenshot', async () => {
    const { harness, page } = setup()
    const escaped = await harness.call('preview_screenshot', { savePath: '../home.png' })
    expect(escaped.isError).toBe(true)
    await writeFile(join(root, 'taken.png'), 'old')
    const taken = await harness.call('preview_screenshot', { savePath: 'taken.png' })
    expect(resultText(taken)).toMatch(/overwrite: true/)
    const unknown = setup({ projectRoot: null })
    expect((await unknown.harness.call('preview_screenshot', { savePath: 'a.png' })).isError).toBe(
      true
    )
    expect(page.screenshot).not.toHaveBeenCalled()
    expect(unknown.page.screenshot).not.toHaveBeenCalled()
  })

  it('refuses savePath when the project folder is unknown', async () => {
    const { harness } = setup({ projectRoot: null })
    const result = await harness.call('preview_screenshot', { savePath: 'a.png' })
    expect(result.isError).toBe(true)
  })

  it('leaves an image over the inline cap out of the result', async () => {
    const { harness, page } = setup()
    page.screenshot.mockResolvedValueOnce(png(800, 600, MAX_INLINE_SCREENSHOT_BYTES + 1))
    const result = await harness.call('preview_screenshot')
    expect(imageOf(result)).toBeUndefined()
    expect(resultText(result)).toMatch(/too large/)
  })
})

describe('preview_console', () => {
  const log = (buffer: ConsoleBuffer, text: string, level: 'info' | 'error' = 'info'): void =>
    buffer.push({ level, text, source: 'http://127.0.0.1:5173/app.js', line: 2, timestamp: 0 })

  it('returns entries with a cursor to page on', async () => {
    const { harness, buffer } = setup()
    log(buffer, 'one')
    log(buffer, 'two', 'error')
    log(buffer, 'three')
    const first = await harness.call('preview_console', { limit: 2 })
    expect(first.structuredContent).toMatchObject({
      projectId: 'project-1',
      cursor: 2,
      more: true,
      dropped: 0
    })
    expect(resultText(first)).toMatch(/\[info\] one/)
    expect(resultText(first)).toMatch(/\[error\] two \(http:\/\/127\.0\.0\.1:5173\/app\.js:2\)/)
    const next = await harness.call('preview_console', { since: 2 })
    expect(
      (next.structuredContent as { entries: Array<{ text: string }> }).entries.map((e) => e.text)
    ).toEqual(['three'])
  })

  it('filters by level and reports dropped entries, without clearing', async () => {
    const { harness, buffer } = setup()
    for (const text of ['1', '2', '3', '4', '5', '6', '7']) log(buffer, text, 'error')
    log(buffer, 'quiet')
    const errors = await harness.call('preview_console', { level: 'error', clear: true })
    expect(errors.structuredContent).toMatchObject({ dropped: 3, cursor: 8 })
    expect(
      (errors.structuredContent as { entries: Array<{ text: string }> }).entries.map((e) => e.text)
    ).toEqual(['4', '5', '6', '7'])
    expect(resultText(errors)).toMatch(/3 earlier entries were dropped/)
    // Reading never deletes, whatever the input says.
    const again = await harness.call('preview_console', { level: 'error' })
    expect((again.structuredContent as { entries: unknown[] }).entries).toHaveLength(4)
  })

  it('is read-only, and clearing is its own destructive tool', () => {
    const { harness } = setup()
    expect(harness.config('preview_console')?.annotations).toMatchObject({ readOnlyHint: true })
    expect(harness.config('preview_console')?.inputSchema).not.toHaveProperty('clear')
    expect(harness.config('preview_console_clear')?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true
    })
  })

  it('clears only up to the given sequence, at or above the given level', async () => {
    const { harness, buffer } = setup()
    log(buffer, 'read error', 'error')
    log(buffer, 'skipped info')
    log(buffer, 'unread error', 'error')
    const read = await harness.call('preview_console', { level: 'error', limit: 1 })
    expect(read.structuredContent).toMatchObject({ cursor: 1, more: true })
    const cleared = await harness.call('preview_console_clear', { through: 1, level: 'error' })
    expect(cleared.isError).toBeUndefined()
    expect(cleared.structuredContent).toMatchObject({ projectId: 'project-1', cleared: 1 })
    const rest = await harness.call('preview_console')
    expect(
      (rest.structuredContent as { entries: Array<{ text: string }> }).entries.map((e) => e.text)
    ).toEqual(['skipped info', 'unread error'])
  })

  it('refuses to clear past the newest message', async () => {
    const { harness, buffer } = setup()
    log(buffer, 'one')
    const result = await harness.call('preview_console_clear', { through: 5 })
    expect(result.isError).toBe(true)
    expect(resultText(result)).toMatch(/newest message \(#1\)/)
    expect(buffer.read({}).entries).toHaveLength(1)
  })

  it('refuses another workspace, naming the active one', async () => {
    const { harness } = setup()
    const calls = [
      harness.call('preview_console', { projectId: 'other' }),
      harness.call('preview_console_clear', { projectId: 'other', through: 1 }),
      harness.call('preview_screenshot', { projectId: 'other' })
    ]
    for (const result of await Promise.all(calls)) {
      expect(result.isError).toBe(true)
      expect(resultText(result)).toMatch(/"other" is not the active workspace/)
      expect(resultText(result)).toContain('"web" (project-1)')
    }
  })
})
