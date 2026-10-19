import { describe, expect, it } from 'vitest'
import {
  PREVIEW_PARTITION_PREFIX,
  PREVIEW_WEBVIEW_PREFERENCES,
  isPreviewPartition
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
