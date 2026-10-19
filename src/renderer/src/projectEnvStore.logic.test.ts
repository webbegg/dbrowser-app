import { describe, expect, it } from 'vitest'

import {
  MAX_ENV_ENTRIES,
  MAX_ENV_KEY_LENGTH,
  MAX_ENV_VALUE_LENGTH,
  type ProjectEnvFile
} from '@shared/contracts/projectEnv'
import {
  checkOverridesDraft,
  draftToOverrides,
  envActionKey,
  envFileGitNotice,
  envKeyError,
  envValueError,
  isEditableFileKey,
  isOverridesDraftDirty,
  overridesToDraft,
  shouldSuggestRestart,
  type OverrideDraftRow
} from './projectEnvStore.logic'

function file(overrides: Partial<ProjectEnvFile> = {}): ProjectEnvFile {
  return { name: '.env', entries: [], raw: '', gitIgnored: true, likelySecret: false, ...overrides }
}

function rows(...entries: Array<[string, string]>): OverrideDraftRow[] {
  return entries.map(([key, value], index) => ({ id: `row-${index}`, key, value }))
}

describe('envKeyError', () => {
  it('accepts POSIX names the contract accepts', () => {
    expect(envKeyError('API_URL')).toBeNull()
    expect(envKeyError('_private1')).toBeNull()
    expect(envKeyError('A'.repeat(MAX_ENV_KEY_LENGTH))).toBeNull()
  })

  it('explains empty, too long, malformed and repeated names', () => {
    expect(envKeyError('')).toBe('Enter a name.')
    expect(envKeyError('A'.repeat(MAX_ENV_KEY_LENGTH + 1))).toMatch(/at most/)
    expect(envKeyError('1ABC')).toMatch(/not starting with a digit/)
    expect(envKeyError('dotted.name')).toMatch(/letters, digits and underscores/)
    expect(envKeyError('WITH SPACE')).toMatch(/letters, digits and underscores/)
    expect(envKeyError('TAKEN', ['OTHER', 'TAKEN'])).toBe('This name is already used.')
  })
})

describe('envValueError', () => {
  it('accepts any bounded value without NUL, and never quotes the value', () => {
    expect(envValueError('')).toBeNull()
    expect(envValueError('multi\nline with "quotes"')).toBeNull()
    expect(envValueError('x'.repeat(MAX_ENV_VALUE_LENGTH + 1))).toMatch(/at most/)
    const message = envValueError('dummy\0value')
    expect(message).toMatch(/NUL/)
    expect(message).not.toContain('dummy')
  })
})

describe('overrides draft', () => {
  it('round-trips saved overrides through draft rows', () => {
    let next = 0
    const saved = [
      { key: 'A', value: '1' },
      { key: 'B', value: '2' }
    ]
    const draft = overridesToDraft(saved, () => `id-${next++}`)
    expect(draft.map((row) => row.id)).toEqual(['id-0', 'id-1'])
    expect(draftToOverrides(draft)).toEqual(saved)
  })

  it('reports each invalid row and a repeated key on its second row', () => {
    const check = checkOverridesDraft(rows(['A', '1'], ['bad key', '2'], ['A', 'x\0']))
    expect(check.valid).toBe(false)
    expect(check.rows).toEqual({
      'row-1': { key: expect.stringMatching(/letters/) },
      'row-2': { key: 'This name is already used.', value: expect.stringMatching(/NUL/) }
    })
    expect(check.list).toBeNull()
    expect(checkOverridesDraft(rows(['A', '1'], ['B', '2']))).toEqual({
      rows: {},
      list: null,
      valid: true
    })
  })

  it('limits the number of overrides and their total length', () => {
    const many = rows(
      ...Array.from({ length: MAX_ENV_ENTRIES + 1 }, (_, i): [string, string] => [`K${i}`, ''])
    )
    expect(checkOverridesDraft(many).list).toMatch(/at most/)
    const long = rows(
      ...Array.from({ length: 9 }, (_, i): [string, string] => [`K${i}`, 'x'.repeat(15_000)])
    )
    expect(checkOverridesDraft(long)).toMatchObject({
      list: expect.stringMatching(/too long/),
      valid: false
    })
  })

  it('is dirty when a row was added, removed, edited or moved', () => {
    const saved = [
      { key: 'A', value: '1' },
      { key: 'B', value: '2' }
    ]
    expect(isOverridesDraftDirty(rows(['A', '1'], ['B', '2']), saved)).toBe(false)
    expect(isOverridesDraftDirty(rows(['A', '1']), saved)).toBe(true)
    expect(isOverridesDraftDirty(rows(['A', '1'], ['B', '2'], ['C', '3']), saved)).toBe(true)
    expect(isOverridesDraftDirty(rows(['A', '1'], ['B', '3']), saved)).toBe(true)
    expect(isOverridesDraftDirty(rows(['B', '2'], ['A', '1']), saved)).toBe(true)
  })
})

describe('envFileGitNotice', () => {
  it('warns only for a likely secret file git would commit', () => {
    expect(envFileGitNotice(file({ likelySecret: true, gitIgnored: false }))).toBe('not-ignored')
    expect(envFileGitNotice(file({ likelySecret: true, gitIgnored: true }))).toBeNull()
    expect(envFileGitNotice(file({ likelySecret: false, gitIgnored: false }))).toBeNull()
  })

  it('reports unknown, neutrally, when git could not tell', () => {
    expect(envFileGitNotice(file({ likelySecret: true, gitIgnored: null }))).toBe('unknown')
    expect(envFileGitNotice(file({ likelySecret: false, gitIgnored: null }))).toBe('unknown')
  })
})

describe('isEditableFileKey', () => {
  it('allows the names dbrowser can write, not the wider dotenv names', () => {
    expect(isEditableFileKey('API_URL')).toBe(true)
    expect(isEditableFileKey('dotted.key-name')).toBe(false)
  })
})

describe('shouldSuggestRestart', () => {
  it('suggests a restart only while the run active at the change is still running', () => {
    expect(
      shouldSuggestRestart({ devServerActive: true, devServerRun: 2, changedDuringRun: 2 })
    ).toBe(true)
    // Restarted since: the new run has the change.
    expect(
      shouldSuggestRestart({ devServerActive: true, devServerRun: 3, changedDuringRun: 2 })
    ).toBe(false)
    // Stopped: the next run picks it up.
    expect(
      shouldSuggestRestart({ devServerActive: false, devServerRun: 2, changedDuringRun: 2 })
    ).toBe(false)
    expect(
      shouldSuggestRestart({ devServerActive: true, devServerRun: 2, changedDuringRun: null })
    ).toBe(false)
  })
})

describe('envActionKey', () => {
  it('names each action distinctly', () => {
    expect(envActionKey({ type: 'file', name: '.env', key: 'A' })).toBe('file:.env:A')
    expect(envActionKey({ type: 'overrides' })).toBe('overrides')
    expect(envActionKey({ type: 'secret', key: 'A' })).toBe('secret:A')
  })
})
