import { describe, expect, it } from 'vitest'
import {
  MAX_PREVIEW_URL_LENGTH,
  PREVIEW_PARTITION_PREFIX,
  PREVIEW_WEBVIEW_PREFERENCES,
  decodePreviewNavigateInput,
  decodePreviewProjectInput,
  decodePreviewRegisterInput,
  decodePreviewScreenshotCopyResult,
  decodePreviewShortcutEvent,
  decodePreviewState,
  detachedPreviewState,
  isPreviewPartition,
  type PreviewState
} from './preview'

describe('isPreviewPartition', () => {
  it('accepts the prefix followed by 16 lowercase hex characters', () => {
    expect(isPreviewPartition(`${PREVIEW_PARTITION_PREFIX}0123456789abcdef`)).toBe(true)
  })

  it('is persistent, so cookies and storage survive restarts', () => {
    expect(PREVIEW_PARTITION_PREFIX.startsWith('persist:')).toBe(true)
  })

  it.each([
    ['the prefix alone', PREVIEW_PARTITION_PREFIX],
    ['a short hash', `${PREVIEW_PARTITION_PREFIX}0123456789abcde`],
    ['a long hash', `${PREVIEW_PARTITION_PREFIX}0123456789abcdef0`],
    ['uppercase hex', `${PREVIEW_PARTITION_PREFIX}0123456789ABCDEF`],
    ['non-hex characters', `${PREVIEW_PARTITION_PREFIX}0123456789abcdeg`],
    ['an in-memory partition', 'dbrowser-preview-0123456789abcdef'],
    ['a foreign partition', 'persist:other-preview-0123456789abcdef'],
    ['the default session', ''],
    ['trailing text', `${PREVIEW_PARTITION_PREFIX}0123456789abcdef/x`]
  ])('rejects %s', (_label, value) => {
    expect(isPreviewPartition(value)).toBe(false)
  })

  it.each([undefined, null, 42, {}])('rejects the non-string %j', (value) => {
    expect(isPreviewPartition(value)).toBe(false)
  })
})

describe('PREVIEW_WEBVIEW_PREFERENCES', () => {
  it('is whitespace-free, since Electron does not trim the keys', () => {
    expect(PREVIEW_WEBVIEW_PREFERENCES).not.toMatch(/\s/)
  })

  it('asks for a sandboxed, isolated guest without Node', () => {
    const entries = Object.fromEntries(
      PREVIEW_WEBVIEW_PREFERENCES.split(',').map((entry) => entry.split('='))
    )
    expect(entries).toEqual({
      sandbox: 'true',
      nodeIntegration: 'false',
      contextIsolation: 'true'
    })
  })
})

const STATE: PreviewState = {
  projectId: 'project-1',
  attached: true,
  url: 'http://localhost:5173/',
  title: 'App',
  loading: false,
  canGoBack: true,
  canGoForward: false,
  crashed: false,
  failure: null,
  zoomFactor: 1.25
}

describe('detachedPreviewState', () => {
  it('describes a project without a guest, keeping its zoom', () => {
    expect(detachedPreviewState('project-1', 1.5)).toEqual({
      projectId: 'project-1',
      attached: false,
      url: '',
      title: '',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      crashed: false,
      failure: null,
      zoomFactor: 1.5
    })
    expect(detachedPreviewState('project-1').zoomFactor).toBe(1)
  })
})

describe('decodePreviewState', () => {
  it('returns a fresh copy with the known fields only', () => {
    const decoded = decodePreviewState({ ...STATE, extra: 'x' })
    expect(decoded).toEqual(STATE)
    expect(decoded).not.toBe(STATE)
  })

  it('keeps a load failure', () => {
    const failure = {
      url: 'http://localhost:1/',
      code: -102,
      description: 'ERR_CONNECTION_REFUSED'
    }
    expect(decodePreviewState({ ...STATE, failure: { ...failure, extra: 1 } })?.failure).toEqual(
      failure
    )
  })

  it.each([
    ['a missing project id', { ...STATE, projectId: '' }],
    ['a non-string url', { ...STATE, url: 7 }],
    ['a non-boolean flag', { ...STATE, loading: 'yes' }],
    ['a zero zoom', { ...STATE, zoomFactor: 0 }],
    ['an infinite zoom', { ...STATE, zoomFactor: Number.POSITIVE_INFINITY }],
    ['a malformed failure', { ...STATE, failure: { url: '', code: 1.5, description: '' } }],
    ['a non-record', 'state']
  ])('rejects %s', (_label, value) => {
    expect(decodePreviewState(value)).toBeNull()
  })
})

describe('preview inputs', () => {
  it('decodes a project input and drops unknown fields', () => {
    expect(decodePreviewProjectInput({ projectId: 'p', partition: 'persist:x' })).toEqual({
      projectId: 'p'
    })
    expect(decodePreviewProjectInput({ projectId: '' })).toBeNull()
    expect(decodePreviewProjectInput({ projectId: 'x'.repeat(201) })).toBeNull()
  })

  it('decodes a register input with a positive integer webContents id', () => {
    expect(decodePreviewRegisterInput({ projectId: 'p', webContentsId: 3, src: 'x' })).toEqual({
      projectId: 'p',
      webContentsId: 3
    })
    for (const webContentsId of [0, -1, 1.5, '3', null]) {
      expect(decodePreviewRegisterInput({ projectId: 'p', webContentsId })).toBeNull()
    }
  })

  it('decodes a navigate input with a bounded url string (main checks the scheme)', () => {
    expect(decodePreviewNavigateInput({ projectId: 'p', url: 'http://a/', x: 1 })).toEqual({
      projectId: 'p',
      url: 'http://a/'
    })
    expect(decodePreviewNavigateInput({ projectId: 'p', url: '' })).toBeNull()
    expect(
      decodePreviewNavigateInput({ projectId: 'p', url: 'x'.repeat(MAX_PREVIEW_URL_LENGTH + 1) })
    ).toBeNull()
  })
})

describe('decodePreviewShortcutEvent', () => {
  it('accepts a known app command', () => {
    expect(
      decodePreviewShortcutEvent({ projectId: 'p', command: 'sidebar.toggle', key: 'b' })
    ).toEqual({ projectId: 'p', command: 'sidebar.toggle' })
  })

  it('rejects an unknown command', () => {
    expect(decodePreviewShortcutEvent({ projectId: 'p', command: 'app.quit' })).toBeNull()
  })
})

describe('decodePreviewScreenshotCopyResult', () => {
  it('keeps a success with its size and a failure with its message', () => {
    expect(
      decodePreviewScreenshotCopyResult({ ok: true, width: 800, height: 600, extra: 1 })
    ).toEqual({ ok: true, width: 800, height: 600 })
    expect(decodePreviewScreenshotCopyResult({ ok: false, error: 'No page.' })).toEqual({
      ok: false,
      error: 'No page.'
    })
  })

  it.each([
    ['null', null],
    ['no flag', { width: 1, height: 1 }],
    ['a negative size', { ok: true, width: -1, height: 1 }],
    ['a fractional size', { ok: true, width: 1.5, height: 1 }],
    ['a failure without a message', { ok: false }],
    ['a huge message', { ok: false, error: 'x'.repeat(5_000) }]
  ])('refuses %s', (_label, value) => {
    expect(decodePreviewScreenshotCopyResult(value)).toBeNull()
  })
})
