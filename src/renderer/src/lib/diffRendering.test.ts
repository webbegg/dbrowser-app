import { describe, expect, it, vi } from 'vitest'

import { buildPatchCacheKey, getRenderablePatch, resolveDiffThemeName } from './diffRendering'

describe('getRenderablePatch', () => {
  it('keeps a hunk whose last line is a blank context line', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const patch = [
      'diff --git a/a.ts b/a.ts',
      '--- a/a.ts',
      '+++ b/a.ts',
      '@@ -1,2 +1,3 @@',
      ' one',
      '+two',
      ' ',
      ''
    ].join('\n')
    const parsed = getRenderablePatch(patch, 'scope')
    expect(parsed?.kind).toBe('files')
    const file = parsed?.kind === 'files' ? parsed.files[0] : undefined
    expect(file?.unifiedLineCount).toBe(3)
    expect(file?.deletionLines).toEqual(['one\n', '\n'])
    expect(error).not.toHaveBeenCalled()
    error.mockRestore()
  })

  it('answers nothing for an empty patch and the raw text for one it cannot read', () => {
    expect(getRenderablePatch(undefined)).toBeNull()
    expect(getRenderablePatch('  \n')).toBeNull()
    expect(getRenderablePatch('not a patch')).toMatchObject({ kind: 'raw', text: 'not a patch' })
  })
})

describe('buildPatchCacheKey', () => {
  it('tells patches apart and keys the same patch the same way in a scope', () => {
    expect(buildPatchCacheKey('a', 's')).toBe(buildPatchCacheKey('a', 's'))
    expect(buildPatchCacheKey('a', 's')).not.toBe(buildPatchCacheKey('b', 's'))
    expect(buildPatchCacheKey('a', 's')).not.toBe(buildPatchCacheKey('a', 't'))
  })
})

describe('resolveDiffThemeName', () => {
  it('follows the app appearance', () => {
    expect(resolveDiffThemeName('dark')).toBe('pierre-dark')
    expect(resolveDiffThemeName('light')).toBe('pierre-light')
  })
})
