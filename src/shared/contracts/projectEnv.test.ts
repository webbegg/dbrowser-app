import { describe, expect, it } from 'vitest'

import {
  MAX_ENV_ENTRIES,
  MAX_ENV_KEY_LENGTH,
  MAX_ENV_TOTAL_LENGTH,
  MAX_ENV_VALUE_LENGTH,
  decodeGlobalEnvSnapshot,
  decodeGlobalSecretKeyInput,
  decodeProjectEnvProjectInput,
  decodeProjectEnvSnapshot,
  decodeProjectSecretKeyInput,
  decodeSetProjectEnvFileValueInput,
  decodeSetGlobalSecretInput,
  decodeSetProjectEnvOverridesInput,
  decodeSetProjectSecretInput,
  isEnvFileName,
  isEnvKey,
  isEnvValue
} from './projectEnv'

describe('isEnvKey', () => {
  it('accepts POSIX-style names only', () => {
    for (const key of ['A', '_', 'API_URL', 'a1_b2', 'x'.repeat(MAX_ENV_KEY_LENGTH)]) {
      expect(isEnvKey(key)).toBe(true)
    }
    for (const key of [
      '',
      '1A',
      'A-B',
      'A.B',
      'A B',
      'A=B',
      'Ä',
      'x'.repeat(MAX_ENV_KEY_LENGTH + 1)
    ]) {
      expect(isEnvKey(key)).toBe(false)
    }
    expect(isEnvKey(42)).toBe(false)
  })
})

describe('isEnvValue', () => {
  it('accepts bounded values without NUL', () => {
    expect(isEnvValue('')).toBe(true)
    expect(isEnvValue('multi\nline "quoted" $HOME')).toBe(true)
    expect(isEnvValue('x'.repeat(MAX_ENV_VALUE_LENGTH))).toBe(true)
    expect(isEnvValue('x'.repeat(MAX_ENV_VALUE_LENGTH + 1))).toBe(false)
    expect(isEnvValue('a\0b')).toBe(false)
    expect(isEnvValue(null)).toBe(false)
  })
})

describe('isEnvFileName', () => {
  it('accepts bare .env file names only, never a path', () => {
    for (const name of ['.env', '.env.local', '.env.development', '.env.production.local']) {
      expect(isEnvFileName(name)).toBe(true)
    }
    for (const name of [
      'env',
      '.envrc',
      '.env.',
      '.env..local',
      '.env/../x',
      '../.env',
      'sub/.env',
      '.env\\local',
      '.env.local\0',
      '/abs/.env',
      ' .env',
      `.env.${'x'.repeat(100)}`
    ]) {
      expect(isEnvFileName(name)).toBe(false)
    }
  })
})

describe('project env input decoders', () => {
  it('keeps only the known fields', () => {
    expect(decodeProjectEnvProjectInput({ projectId: 'p', extra: 1 })).toEqual({ projectId: 'p' })
    expect(
      decodeSetProjectEnvFileValueInput({
        projectId: 'p',
        name: '.env.local',
        key: 'API_URL',
        value: 'http://localhost:3000',
        path: '/etc/passwd'
      })
    ).toEqual({
      projectId: 'p',
      name: '.env.local',
      key: 'API_URL',
      value: 'http://localhost:3000'
    })
    expect(
      decodeSetProjectSecretInput({ projectId: 'p', key: 'TOKEN', value: 'dummy', x: 1 })
    ).toEqual({ projectId: 'p', key: 'TOKEN', value: 'dummy' })
    expect(decodeProjectSecretKeyInput({ projectId: 'p', key: 'TOKEN', value: 'x' })).toEqual({
      projectId: 'p',
      key: 'TOKEN'
    })
  })

  it('accepts a null value as a removal and rejects bad names, keys and values', () => {
    const base = { projectId: 'p', name: '.env', key: 'A', value: null }
    expect(decodeSetProjectEnvFileValueInput(base)).toEqual(base)
    expect(decodeSetProjectEnvFileValueInput({ ...base, name: '../.env' })).toBeNull()
    expect(decodeSetProjectEnvFileValueInput({ ...base, name: 'package.json' })).toBeNull()
    expect(decodeSetProjectEnvFileValueInput({ ...base, key: 'A-B' })).toBeNull()
    expect(decodeSetProjectEnvFileValueInput({ ...base, value: 'a\0' })).toBeNull()
    expect(decodeSetProjectEnvFileValueInput({ ...base, projectId: '' })).toBeNull()
    expect(decodeSetProjectSecretInput({ projectId: 'p', key: '1X', value: 'v' })).toBeNull()
    expect(decodeProjectSecretKeyInput({ projectId: 'p' })).toBeNull()
    expect(decodeProjectEnvProjectInput(null)).toBeNull()
  })

  it('bounds the overrides and refuses repeated keys', () => {
    const entry = (index: number): { key: string; value: string } => ({
      key: `K${index}`,
      value: 'v'
    })
    const many = Array.from({ length: MAX_ENV_ENTRIES }, (_, index) => entry(index))
    expect(
      decodeSetProjectEnvOverridesInput({ projectId: 'p', entries: many })?.entries
    ).toHaveLength(MAX_ENV_ENTRIES)
    expect(
      decodeSetProjectEnvOverridesInput({ projectId: 'p', entries: [...many, entry(-1)] })
    ).toBeNull()
    expect(
      decodeSetProjectEnvOverridesInput({ projectId: 'p', entries: [entry(1), entry(1)] })
    ).toBeNull()
    const big = Array.from({ length: 10 }, (_, index) => ({
      key: `K${index}`,
      value: 'x'.repeat(MAX_ENV_TOTAL_LENGTH / 10)
    }))
    expect(decodeSetProjectEnvOverridesInput({ projectId: 'p', entries: big })).toBeNull()
    expect(
      decodeSetProjectEnvOverridesInput({
        projectId: 'p',
        entries: [{ key: 'A', value: 'v', extra: true }]
      })
    ).toEqual({ projectId: 'p', entries: [{ key: 'A', value: 'v' }] })
    expect(decodeSetProjectEnvOverridesInput({ projectId: 'p', entries: {} })).toBeNull()
  })
})

describe('decodeProjectEnvSnapshot', () => {
  const snapshot = {
    projectId: 'p',
    files: [
      {
        name: '.env',
        entries: [{ key: 'my.key', value: 'v' }],
        raw: 'my.key=v\n',
        gitIgnored: null,
        likelySecret: false,
        path: '/repo/.env'
      }
    ],
    overrides: [{ key: 'A', value: '1' }],
    secrets: [{ key: 'TOKEN', value: 'must not survive' }],
    secretsAvailable: true,
    inheritedKeys: [
      { key: 'NPM_TOKEN', overridden: false, value: 'must not survive' },
      { key: 'TOKEN', overridden: true }
    ]
  }

  it('keeps only the known fields and never a secret value', () => {
    expect(decodeProjectEnvSnapshot(snapshot)).toEqual({
      projectId: 'p',
      files: [
        {
          name: '.env',
          entries: [{ key: 'my.key', value: 'v' }],
          raw: 'my.key=v\n',
          gitIgnored: null,
          likelySecret: false
        }
      ],
      overrides: [{ key: 'A', value: '1' }],
      secrets: [{ key: 'TOKEN' }],
      secretsAvailable: true,
      inheritedKeys: [
        { key: 'NPM_TOKEN', overridden: false },
        { key: 'TOKEN', overridden: true }
      ]
    })
  })

  it('rejects malformed snapshots', () => {
    expect(decodeProjectEnvSnapshot({ ...snapshot, secretsAvailable: 'yes' })).toBeNull()
    expect(
      decodeProjectEnvSnapshot({ ...snapshot, files: [{ ...snapshot.files[0], name: 'x/.env' }] })
    ).toBeNull()
    expect(
      decodeProjectEnvSnapshot({ ...snapshot, files: [{ ...snapshot.files[0], gitIgnored: 1 }] })
    ).toBeNull()
    expect(decodeProjectEnvSnapshot({ ...snapshot, secrets: [{ key: 'a-b' }] })).toBeNull()
  })

  it('rejects malformed inherited keys', () => {
    expect(decodeProjectEnvSnapshot({ ...snapshot, inheritedKeys: undefined })).toBeNull()
    for (const inheritedKeys of [
      null,
      [{ key: 'a-b', overridden: false }],
      [{ key: 'A' }],
      [{ key: 'A', overridden: 'yes' }],
      ['A'],
      Array.from({ length: MAX_ENV_ENTRIES + 1 }, (_, index) => ({
        key: `K${index}`,
        overridden: false
      }))
    ]) {
      expect(decodeProjectEnvSnapshot({ ...snapshot, inheritedKeys })).toBeNull()
    }
  })
})

describe('global secret inputs', () => {
  it('takes a key and a value, no project, with the project secret rules', () => {
    expect(decodeSetGlobalSecretInput({ key: 'NPM_TOKEN', value: 'v', projectId: 'p' })).toEqual({
      key: 'NPM_TOKEN',
      value: 'v'
    })
    expect(decodeSetGlobalSecretInput({ key: 'a-b', value: 'v' })).toBeNull()
    expect(decodeSetGlobalSecretInput({ key: 'A', value: 'a\0' })).toBeNull()
    expect(
      decodeSetGlobalSecretInput({ key: 'A', value: 'x'.repeat(MAX_ENV_VALUE_LENGTH + 1) })
    ).toBeNull()
    expect(decodeSetGlobalSecretInput({ key: 'A' })).toBeNull()

    expect(decodeGlobalSecretKeyInput({ key: 'A', value: 'v' })).toEqual({ key: 'A' })
    expect(decodeGlobalSecretKeyInput({ key: '1A' })).toBeNull()
    expect(decodeGlobalSecretKeyInput('A')).toBeNull()
  })
})

describe('decodeGlobalEnvSnapshot', () => {
  it('keeps the keys and never a value', () => {
    expect(
      decodeGlobalEnvSnapshot({
        secrets: [{ key: 'TOKEN', value: 'must not survive' }],
        secretsAvailable: false,
        projectId: 'p'
      })
    ).toEqual({ secrets: [{ key: 'TOKEN' }], secretsAvailable: false })
  })

  it('rejects malformed snapshots', () => {
    expect(decodeGlobalEnvSnapshot({ secrets: [], secretsAvailable: 'yes' })).toBeNull()
    expect(
      decodeGlobalEnvSnapshot({ secrets: [{ key: 'a-b' }], secretsAvailable: true })
    ).toBeNull()
    expect(
      decodeGlobalEnvSnapshot({
        secrets: Array.from({ length: MAX_ENV_ENTRIES + 1 }, (_, i) => ({ key: `K${i}` })),
        secretsAvailable: true
      })
    ).toBeNull()
    expect(decodeGlobalEnvSnapshot(null)).toBeNull()
  })
})
