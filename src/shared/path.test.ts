// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
// Ported from the upstream shared path tests; cases for helpers that are not
// ported (workspace file links) are left out.
import { describe, expect, it } from 'vitest'

import {
  isExplicitRelativePath,
  isUncPath,
  isWindowsAbsolutePath,
  isWindowsDrivePath,
  newProjectFolderName,
  normalizeProjectPathForComparison,
  normalizeProjectPathForDispatch
} from './path'

describe('path helpers', () => {
  it('detects windows drive paths', () => {
    expect(isWindowsDrivePath('C:\\repo')).toBe(true)
    expect(isWindowsDrivePath('D:/repo')).toBe(true)
    expect(isWindowsDrivePath('/repo')).toBe(false)
  })

  it('detects UNC paths', () => {
    expect(isUncPath('\\\\server\\share\\repo')).toBe(true)
    expect(isUncPath('C:\\repo')).toBe(false)
  })

  it('detects windows absolute paths', () => {
    expect(isWindowsAbsolutePath('C:\\repo')).toBe(true)
    expect(isWindowsAbsolutePath('\\\\server\\share\\repo')).toBe(true)
    expect(isWindowsAbsolutePath('./repo')).toBe(false)
  })

  it('detects explicit relative paths', () => {
    expect(isExplicitRelativePath('.')).toBe(true)
    expect(isExplicitRelativePath('..')).toBe(true)
    expect(isExplicitRelativePath('./repo')).toBe(true)
    expect(isExplicitRelativePath('..\\repo')).toBe(true)
    expect(isExplicitRelativePath('~/repo')).toBe(false)
  })

  it('normalizes a bare Windows drive root the same as one with a trailing separator', () => {
    // `C:`, `C:\` and `C:/` all refer to the drive root and must compare equal.
    expect(normalizeProjectPathForDispatch('C:')).toBe('C:\\')
    expect(normalizeProjectPathForComparison('C:')).toBe('c:\\')
    expect(normalizeProjectPathForComparison('C:')).toBe(normalizeProjectPathForComparison('C:\\'))
    expect(normalizeProjectPathForComparison('C:')).toBe(normalizeProjectPathForComparison('C:/'))
    // Non-root drive paths keep their trailing separator trimmed as before.
    expect(normalizeProjectPathForDispatch('C:\\repo\\')).toBe('C:\\repo')
  })

  it("names a new project's folder from any typed name", () => {
    expect(newProjectFolderName('Pinball Stats')).toBe('pinball-stats')
    expect(newProjectFolderName('  Café & Crème!  ')).toBe('cafe-creme')
    expect(newProjectFolderName('../../etc')).toBe('etc')
    // Nothing usable left, so the folder falls back to a fixed name.
    expect(newProjectFolderName('🎱🎱')).toBe('project')
    expect(newProjectFolderName(`${'a'.repeat(63)} b`)).toBe('a'.repeat(63))
    // Windows cannot make folders with device names.
    expect(newProjectFolderName('Con')).toBe('con-project')
    expect(newProjectFolderName('LPT1')).toBe('lpt1-project')
    expect(newProjectFolderName('console')).toBe('console')
  })
})
