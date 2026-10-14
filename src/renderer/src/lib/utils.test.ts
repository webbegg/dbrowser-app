// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import { describe, assert, it } from 'vitest'
import { getLocalFileManagerName, isWindowsPlatform } from './utils'

describe('getLocalFileManagerName', () => {
  it.each([
    ['MacIntel', 'Finder'],
    ['Win32', 'File Explorer'],
    ['Linux', 'Files']
  ])('uses the %s file manager name', (platform, expected) => {
    assert.strictEqual(getLocalFileManagerName(platform), expected)
  })
})

describe('isWindowsPlatform', () => {
  it('matches Windows platform identifiers', () => {
    assert.isTrue(isWindowsPlatform('Win32'))
    assert.isTrue(isWindowsPlatform('Windows'))
    assert.isTrue(isWindowsPlatform('windows_nt'))
  })

  it('does not match darwin', () => {
    assert.isFalse(isWindowsPlatform('darwin'))
  })
})
