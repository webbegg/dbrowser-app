import { spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { MAX_ENV_ENTRIES, MAX_ENV_FILE_BYTES } from '@shared/contracts/projectEnv'
import { runCommand as realRunCommand, type RunCommand } from '../providers/runCommand'
import type { SafeStorageLike } from '../sourceControl/github/gitHubTokenStore'
import { createProjectEnvService, type ProjectEnvService } from './projectEnvService'
import {
  createGlobalSecretsStore,
  createProjectEnvStore,
  SecretEncryptionUnavailableError
} from './projectEnvStore'

const safeStorage: SafeStorageLike = {
  isEncryptionAvailable: () => true,
  encryptString: (plainText) => Buffer.from(`enc:${Buffer.from(plainText).toString('base64')}`),
  decryptString: (encrypted) => Buffer.from(encrypted.toString().slice(4), 'base64').toString()
}

let root: string
let project: string
let outside: string
let gitCalls: Array<{ command: string; args: readonly string[]; cwd: string | undefined }>
let gitAnswer: Awaited<ReturnType<RunCommand>> | Error

const fakeGit: RunCommand = async (command, args, options) => {
  gitCalls.push({ command, args, cwd: options.cwd })
  if (gitAnswer instanceof Error) throw gitAnswer
  return gitAnswer
}

function service(
  options: {
    encryption?: boolean
    runCommand?: RunCommand
    safeStorage?: SafeStorageLike
    platform?: NodeJS.Platform
    warn?: (...args: unknown[]) => void
  } = {}
): ProjectEnvService {
  const storage: SafeStorageLike = {
    ...(options.safeStorage ?? safeStorage),
    isEncryptionAvailable: () => options.encryption ?? true
  }
  return createProjectEnvService({
    resolveProject: async (projectId) =>
      projectId === 'project-1' || projectId === 'project-2' ? { workspaceRoot: project } : null,
    store: createProjectEnvStore({
      directory: join(root, 'userData'),
      safeStorage: storage,
      platform: options.platform
    }),
    globalSecrets: createGlobalSecretsStore({
      directory: join(root, 'userData'),
      safeStorage: storage,
      platform: options.platform,
      warn: options.warn
    }),
    runCommand: options.runCommand ?? fakeGit,
    gitEnv: () => process.env,
    ready: Promise.resolve(),
    warn: options.warn
  })
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dbrowser-project-env-'))
  project = join(root, 'app')
  outside = join(root, 'outside')
  await mkdir(project)
  await mkdir(outside)
  gitCalls = []
  gitAnswer = { code: 1, stdout: '', stderr: '' }
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('getSnapshot', () => {
  it("lists only the root's own .env* files, never following symlinks", async () => {
    await writeFile(join(project, '.env'), '# shared\nAPI_URL=http://localhost:3000\n')
    await writeFile(join(project, '.env.development.local'), 'DEBUG=1\n')
    await writeFile(join(project, '.envrc'), 'use nvm\n')
    await writeFile(join(project, 'package.json'), '{}')
    await mkdir(join(project, '.env.d'))
    await mkdir(join(project, 'sub'))
    await writeFile(join(project, 'sub', '.env'), 'NESTED=1\n')
    await writeFile(join(outside, 'secrets'), 'STOLEN=1\n')
    await symlink(join(outside, 'secrets'), join(project, '.env.local'))

    const snapshot = await service().get({ projectId: 'project-1' })

    expect(snapshot.files.map((file) => file.name)).toEqual(['.env', '.env.development.local'])
    expect(snapshot.files[0]).toEqual({
      name: '.env',
      entries: [{ key: 'API_URL', value: 'http://localhost:3000' }],
      raw: '# shared\nAPI_URL=http://localhost:3000\n',
      gitIgnored: false,
      likelySecret: false
    })
    expect(snapshot).toMatchObject({ projectId: 'project-1', overrides: [], secrets: [] })
  })

  it('shows a file too large to edit without its contents', async () => {
    await writeFile(join(project, '.env'), `A=${'x'.repeat(MAX_ENV_FILE_BYTES)}\n`)

    const snapshot = await service().get({ projectId: 'project-1' })

    expect(snapshot.files).toEqual([
      { name: '.env', entries: [], raw: null, gitIgnored: false, likelySecret: false }
    ])
    await expect(
      service().setFileValue({ projectId: 'project-1', name: '.env', key: 'A', value: '1' })
    ).rejects.toThrow('too large')
  })

  it('rejects unknown projects', async () => {
    await expect(service().get({ projectId: 'nope' })).rejects.toThrow('Project not found')
  })
})

describe('gitignore check', () => {
  it('asks git which files it ignores, in the project folder', async () => {
    await writeFile(join(project, '.env'), 'A=1\n')
    await writeFile(join(project, '.env.local'), 'B=2\n')
    await writeFile(join(project, '.env.production'), 'STRIPE_SECRET_KEY=dummy\n')
    gitAnswer = { code: 0, stdout: '.env.local\n', stderr: '' }

    const { files } = await service().get({ projectId: 'project-1' })

    expect(gitCalls).toEqual([
      {
        command: 'git',
        args: ['check-ignore', '--', '.env', '.env.local', '.env.production'],
        cwd: project
      }
    ])
    expect(
      files.map(({ name, gitIgnored, likelySecret }) => [name, gitIgnored, likelySecret])
    ).toEqual([
      ['.env', false, false],
      ['.env.local', true, true],
      ['.env.production', false, true]
    ])
  })

  it('reports unknown outside a repository or without git', async () => {
    await writeFile(join(project, '.env'), 'A=1\n')

    gitAnswer = { code: 128, stdout: '', stderr: 'fatal: not a git repository' }
    expect((await service().get({ projectId: 'project-1' })).files[0]?.gitIgnored).toBeNull()

    gitAnswer = Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' })
    expect((await service().get({ projectId: 'project-1' })).files[0]?.gitIgnored).toBeNull()
  })

  it('does not run git when there is no .env file', async () => {
    await service().get({ projectId: 'project-1' })
    expect(gitCalls).toEqual([])
  })

  const hasGit = spawnSync('git', ['--version']).status === 0
  it.skipIf(!hasGit)('matches what a real git repository ignores', async () => {
    spawnSync('git', ['init', '-q'], { cwd: project })
    await writeFile(join(project, '.gitignore'), '*.local\n')
    await writeFile(join(project, '.env'), 'A=1\n')
    await writeFile(join(project, '.env.local'), 'B=2\n')

    const { files } = await service({ runCommand: realRunCommand }).get({ projectId: 'project-1' })

    expect(files.map((file) => [file.name, file.gitIgnored])).toEqual([
      ['.env', false],
      ['.env.local', true]
    ])
  })
})

describe('setFileValue', () => {
  it('rewrites only the edited line', async () => {
    const content = '# keep me\nexport A = 1 # one\n\nB="two"\n'
    await writeFile(join(project, '.env'), content)

    const snapshot = await service().setFileValue({
      projectId: 'project-1',
      name: '.env',
      key: 'A',
      value: 'new value'
    })

    const written = await readFile(join(project, '.env'), 'utf8')
    expect(written).toBe('# keep me\nexport A = new value # one\n\nB="two"\n')
    expect(snapshot.files[0]?.entries).toEqual([
      { key: 'A', value: 'new value' },
      { key: 'B', value: 'two' }
    ])
  })

  it('creates a missing file for a new key, and removes keys', async () => {
    const env = service()
    await env.setFileValue({ projectId: 'project-1', name: '.env.local', key: 'TOKEN', value: 'x' })
    expect(await readFile(join(project, '.env.local'), 'utf8')).toBe('TOKEN=x\n')

    await env.setFileValue({
      projectId: 'project-1',
      name: '.env.local',
      key: 'TOKEN',
      value: null
    })
    expect(await readFile(join(project, '.env.local'), 'utf8')).toBe('')

    await env.setFileValue({ projectId: 'project-1', name: '.env.test', key: 'TOKEN', value: null })
    await expect(stat(join(project, '.env.test'))).rejects.toThrow()
  })

  it('writes a value with CRLF line breaks as the LF value Vite reads', async () => {
    await writeFile(join(project, '.env'), 'A=1\r\n')

    const snapshot = await service().setFileValue({
      projectId: 'project-1',
      name: '.env',
      key: 'A',
      value: 'one\r\ntwo'
    })

    expect(await readFile(join(project, '.env'), 'utf8')).toBe("A='one\ntwo'\r\n")
    expect(snapshot.files[0]?.entries).toEqual([{ key: 'A', value: 'one\ntwo' }])
  })

  it('keeps the file mode', async () => {
    if (process.platform === 'win32') return
    await writeFile(join(project, '.env'), 'A=1\n', { mode: 0o640 })
    await service().setFileValue({ projectId: 'project-1', name: '.env', key: 'A', value: '2' })
    expect((await stat(join(project, '.env'))).mode & 0o777).toBe(0o640)
  })

  it('never writes through a symlink or outside the project folder', async () => {
    await writeFile(join(outside, 'target'), 'A=1\n')
    await symlink(join(outside, 'target'), join(project, '.env'))
    const env = service()

    await expect(
      env.setFileValue({ projectId: 'project-1', name: '.env', key: 'A', value: '2' })
    ).rejects.toThrow('not a regular file')
    for (const name of [
      '../outside/.env',
      '.env/../../x',
      'sub/.env',
      '/tmp/.env',
      'package.json'
    ]) {
      await expect(
        env.setFileValue({ projectId: 'project-1', name, key: 'A', value: '2' })
      ).rejects.toThrow('Invalid env file name')
    }
    await expect(
      env.setFileValue({ projectId: 'project-1', name: '.env.local', key: 'A-B', value: '2' })
    ).rejects.toThrow('Invalid variable name')
    expect(await readFile(join(outside, 'target'), 'utf8')).toBe('A=1\n')
  })
})

describe('overrides and secrets', () => {
  it('merges overrides then secrets for spawns, a secret winning over an override', async () => {
    const env = service()
    await env.setOverrides({
      projectId: 'project-1',
      entries: [
        { key: 'API_URL', value: 'http://localhost:3000' },
        { key: 'SHARED', value: 'from-override' }
      ]
    })
    await env.setSecret({ projectId: 'project-1', key: 'SHARED', value: 'from-secret' })
    await env.setSecret({ projectId: 'project-1', key: 'TOKEN', value: 'dummy-token' })

    expect(await env.spawnEnv('project-1')).toEqual({
      API_URL: 'http://localhost:3000',
      SHARED: 'from-secret',
      TOKEN: 'dummy-token'
    })
    expect(await env.spawnEnv('unknown')).toEqual({})
  })

  it('masks secrets in snapshots and reveals one only on request', async () => {
    const env = service()
    const snapshot = await env.setSecret({
      projectId: 'project-1',
      key: 'TOKEN',
      value: 'dummy-token'
    })

    expect(snapshot.secrets).toEqual([{ key: 'TOKEN' }])
    expect(snapshot.secretsAvailable).toBe(true)
    expect(JSON.stringify(snapshot)).not.toContain('dummy-token')
    await expect(env.revealSecret({ projectId: 'project-1', key: 'TOKEN' })).resolves.toBe(
      'dummy-token'
    )
    await expect(env.revealSecret({ projectId: 'project-1', key: 'OTHER' })).resolves.toBeNull()

    const after = await env.deleteSecret({ projectId: 'project-1', key: 'TOKEN' })
    expect(after.secrets).toEqual([])
  })

  it('refuses secrets without encryption, with a clear error', async () => {
    const env = service({ encryption: false })

    expect((await env.get({ projectId: 'project-1' })).secretsAvailable).toBe(false)
    await expect(
      env.setSecret({ projectId: 'project-1', key: 'TOKEN', value: 'dummy' })
    ).rejects.toThrow('no encryption')
  })

  it('refuses to store anything for an unknown project', async () => {
    const env = service()
    await expect(
      env.setOverrides({ projectId: 'nope', entries: [{ key: 'A', value: '1' }] })
    ).rejects.toThrow('Project not found')
    await expect(env.setSecret({ projectId: 'nope', key: 'A', value: '1' })).rejects.toThrow(
      'Project not found'
    )
  })

  it('spawns without overrides and secrets when they cannot be read, warning without details', async () => {
    const store = createProjectEnvStore({ directory: join(root, 'userData'), safeStorage })
    const warnings: unknown[][] = []
    const env = createProjectEnvService({
      resolveProject: async () => ({ workspaceRoot: project }),
      store: {
        ...store,
        readSecrets: () => Promise.reject(new Error('EACCES: dummy-secret-value'))
      },
      globalSecrets: createGlobalSecretsStore({ directory: join(root, 'userData'), safeStorage }),
      runCommand: fakeGit,
      warn: (...args) => warnings.push(args)
    })
    await store.writeOverrides('project-1', [{ key: 'A', value: 'dummy' }])

    expect(await env.spawnEnv('project-1')).toEqual({})
    expect(warnings).toHaveLength(1)
    expect(JSON.stringify(warnings)).not.toMatch(/dummy|EACCES/)
  })

  it("forgets a removed project's overrides and secrets", async () => {
    const env = service()
    await env.setOverrides({ projectId: 'project-1', entries: [{ key: 'A', value: '1' }] })
    await env.setSecret({ projectId: 'project-1', key: 'TOKEN', value: 'dummy' })

    await env.removeProject('project-1')

    expect(await env.spawnEnv('project-1')).toEqual({})
  })
})

describe('global secrets', () => {
  it('gives spawns global secrets, then project overrides, then project secrets', async () => {
    const env = service()
    await env.setGlobalSecret({ key: 'ONLY_GLOBAL', value: 'g-only' })
    await env.setGlobalSecret({ key: 'BY_OVERRIDE', value: 'g-override' })
    await env.setGlobalSecret({ key: 'BY_SECRET', value: 'g-secret' })
    await env.setGlobalSecret({ key: 'BY_BOTH', value: 'g-both' })
    await env.setOverrides({
      projectId: 'project-1',
      entries: [
        { key: 'BY_OVERRIDE', value: 'p-override' },
        { key: 'BY_BOTH', value: 'p-override' }
      ]
    })
    await env.setSecret({ projectId: 'project-1', key: 'BY_SECRET', value: 'p-secret' })
    await env.setSecret({ projectId: 'project-1', key: 'BY_BOTH', value: 'p-secret' })

    expect(await env.spawnEnv('project-1')).toEqual({
      ONLY_GLOBAL: 'g-only',
      BY_OVERRIDE: 'p-override',
      BY_SECRET: 'p-secret',
      BY_BOTH: 'p-secret'
    })
  })
})

describe('inherited global keys in the project snapshot', () => {
  it('lists the inherited keys without values, flagging the ones the project defines', async () => {
    const env = service()
    await env.setGlobalSecret({ key: 'ONLY_GLOBAL', value: 'dummy-only' })
    await env.setGlobalSecret({ key: 'BY_OVERRIDE', value: 'dummy-override' })
    await env.setGlobalSecret({ key: 'BY_SECRET', value: 'dummy-secret' })
    await env.setOverrides({
      projectId: 'project-1',
      entries: [{ key: 'BY_OVERRIDE', value: 'p-override' }]
    })
    const snapshot = await env.setSecret({
      projectId: 'project-1',
      key: 'BY_SECRET',
      value: 'p-secret'
    })

    // In the order of the Settings list.
    expect(snapshot.inheritedKeys).toEqual([
      { key: 'ONLY_GLOBAL', overridden: false },
      { key: 'BY_OVERRIDE', overridden: true },
      { key: 'BY_SECRET', overridden: true }
    ])
    expect(JSON.stringify(snapshot)).not.toMatch(/dummy/)
    // Another project inherits the same keys, overriding none of them.
    expect((await env.get({ projectId: 'project-2' })).inheritedKeys).toEqual([
      { key: 'ONLY_GLOBAL', overridden: false },
      { key: 'BY_OVERRIDE', overridden: false },
      { key: 'BY_SECRET', overridden: false }
    ])
  })

  it('updates the inherited keys after each change, with none when there are no global secrets', async () => {
    const env = service()
    expect((await env.get({ projectId: 'project-1' })).inheritedKeys).toEqual([])

    await env.setGlobalSecret({ key: 'TOKEN', value: 'dummy' })
    expect((await env.get({ projectId: 'project-1' })).inheritedKeys).toEqual([
      { key: 'TOKEN', overridden: false }
    ])

    let snapshot = await env.setOverrides({
      projectId: 'project-1',
      entries: [{ key: 'TOKEN', value: 'mine' }]
    })
    expect(snapshot.inheritedKeys).toEqual([{ key: 'TOKEN', overridden: true }])

    snapshot = await env.setOverrides({ projectId: 'project-1', entries: [] })
    expect(snapshot.inheritedKeys).toEqual([{ key: 'TOKEN', overridden: false }])

    await env.setSecret({ projectId: 'project-1', key: 'TOKEN', value: 'mine' })
    snapshot = await env.deleteSecret({ projectId: 'project-1', key: 'TOKEN' })
    expect(snapshot.inheritedKeys).toEqual([{ key: 'TOKEN', overridden: false }])

    await env.deleteGlobalSecret({ key: 'TOKEN' })
    expect((await env.get({ projectId: 'project-1' })).inheritedKeys).toEqual([])
  })

  it('shows the project with no inherited keys when the global secrets cannot be read', async () => {
    const userData = join(root, 'userData')
    const env = createProjectEnvService({
      resolveProject: async () => ({ workspaceRoot: project }),
      store: createProjectEnvStore({ directory: userData, safeStorage }),
      globalSecrets: {
        ...createGlobalSecretsStore({ directory: userData, safeStorage }),
        readSecrets: () => Promise.reject(new Error('EACCES: dummy-secret-value'))
      },
      runCommand: fakeGit,
      warn: () => undefined
    })
    await env.setOverrides({ projectId: 'project-1', entries: [{ key: 'A', value: '1' }] })

    const snapshot = await env.get({ projectId: 'project-1' })
    expect(snapshot.overrides).toEqual([{ key: 'A', value: '1' }])
    expect(snapshot.inheritedKeys).toEqual([])
  })
})

describe('global secrets: storage and lifecycle', () => {
  it('leaves spawns exactly as before when there are no global secrets', async () => {
    const env = service()
    await env.setOverrides({
      projectId: 'project-1',
      entries: [
        { key: 'API_URL', value: 'http://localhost:3000' },
        { key: 'SHARED', value: 'from-override' }
      ]
    })
    await env.setSecret({ projectId: 'project-1', key: 'SHARED', value: 'from-secret' })
    const today = { API_URL: 'http://localhost:3000', SHARED: 'from-secret' }

    expect(await env.spawnEnv('project-1')).toEqual(today)
    expect(await env.spawnEnv('unknown')).toEqual({})

    // Added, then deleted: nothing of it remains.
    await env.setGlobalSecret({ key: 'GONE', value: 'dummy' })
    await env.deleteGlobalSecret({ key: 'GONE' })
    expect(await env.spawnEnv('project-1')).toEqual(today)
    expect(await env.spawnEnv('unknown')).toEqual({})
  })

  it('gives the same global secret to every project', async () => {
    const env = service()
    await env.setGlobalSecret({ key: 'NPM_TOKEN', value: 'dummy-npm' })
    await env.setOverrides({ projectId: 'project-2', entries: [{ key: 'A', value: '1' }] })

    expect(await env.spawnEnv('project-1')).toEqual({ NPM_TOKEN: 'dummy-npm' })
    expect(await env.spawnEnv('project-2')).toEqual({ NPM_TOKEN: 'dummy-npm', A: '1' })
  })

  it('lists global keys only, reveals one on request, and deletes one', async () => {
    const env = service()
    expect(await env.getGlobal()).toEqual({ secrets: [], secretsAvailable: true })

    await env.setGlobalSecret({ key: 'GITHUB_TOKEN', value: 'dummy-gh' })
    const snapshot = await env.setGlobalSecret({ key: 'OPENAI_API_KEY', value: 'dummy-ai' })
    expect(snapshot).toEqual({
      secrets: [{ key: 'GITHUB_TOKEN' }, { key: 'OPENAI_API_KEY' }],
      secretsAvailable: true
    })
    expect(JSON.stringify(snapshot)).not.toMatch(/dummy/)
    expect(JSON.stringify(await env.get({ projectId: 'project-1' }))).not.toMatch(/dummy/)

    // Replacing keeps one entry with the new value.
    await env.setGlobalSecret({ key: 'GITHUB_TOKEN', value: 'dummy-gh-2' })
    await expect(env.revealGlobalSecret({ key: 'GITHUB_TOKEN' })).resolves.toBe('dummy-gh-2')
    await expect(env.revealGlobalSecret({ key: 'MISSING' })).resolves.toBeNull()

    expect(await env.deleteGlobalSecret({ key: 'GITHUB_TOKEN' })).toEqual({
      secrets: [{ key: 'OPENAI_API_KEY' }],
      secretsAvailable: true
    })
    await expect(env.revealGlobalSecret({ key: 'GITHUB_TOKEN' })).resolves.toBeNull()
  })

  it("keeps global secrets encrypted in their own folder of dbrowser's data, never in a project", async () => {
    const env = service()
    await env.setGlobalSecret({ key: 'TOKEN', value: 'dummy-token' })

    const folder = join(root, 'userData', 'global-env')
    const names = await readdir(folder)
    expect(names).toHaveLength(1)
    expect(names[0]).toMatch(/\.secrets\.enc$/)
    const file = join(folder, names[0])
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect(await readFile(file, 'utf8')).not.toContain('dummy-token')
    await expect(readdir(join(root, 'userData', 'project-env'))).rejects.toThrow('ENOENT')
    expect(await readdir(project)).toEqual([])
  })

  it('refuses global secrets without encryption, writing nothing', async () => {
    for (const env of [
      service({ encryption: false }),
      service({
        platform: 'linux',
        safeStorage: { ...safeStorage, getSelectedStorageBackend: () => 'basic_text' }
      })
    ]) {
      expect((await env.getGlobal()).secretsAvailable).toBe(false)
      await expect(env.setGlobalSecret({ key: 'TOKEN', value: 'dummy' })).rejects.toBeInstanceOf(
        SecretEncryptionUnavailableError
      )
    }
    await expect(readdir(join(root, 'userData'))).rejects.toThrow('ENOENT')
  })

  it('explains missing encryption for global secrets without suggesting an override', async () => {
    const env = service({ encryption: false })

    const globalError = await env
      .setGlobalSecret({ key: 'TOKEN', value: 'dummy' })
      .catch((cause: unknown) => cause)
    const projectError = await env
      .setSecret({ projectId: 'project-1', key: 'TOKEN', value: 'dummy' })
      .catch((cause: unknown) => cause)

    expect(globalError).toBeInstanceOf(SecretEncryptionUnavailableError)
    expect(globalError).toMatchObject({ code: 'ENCRYPTION_UNAVAILABLE' })
    expect((globalError as Error).message).toBe(
      'This system offers no encryption for saved secrets, so the secret was not saved. ' +
        'Export it in your shell profile instead.'
    )
    expect(projectError).toMatchObject({
      code: 'ENCRYPTION_UNAVAILABLE',
      message:
        'This system offers no encryption for saved secrets, so the secret was not saved. ' +
        'Set it as an override instead, or export it in your shell profile.'
    })
  })

  it('applies the project secret limits to global secrets', async () => {
    const env = service()
    for (let index = 0; index < MAX_ENV_ENTRIES; index += 1) {
      await env.setGlobalSecret({ key: `K${index}`, value: 'v' })
    }
    await expect(env.setGlobalSecret({ key: 'ONE_MORE', value: 'v' })).rejects.toThrow(
      `at most ${MAX_ENV_ENTRIES} global secrets`
    )
    expect((await env.getGlobal()).secrets).toHaveLength(MAX_ENV_ENTRIES)
  })

  it('keeps global secrets when a project is removed', async () => {
    const env = service()
    await env.setGlobalSecret({ key: 'TOKEN', value: 'dummy' })
    await env.setSecret({ projectId: 'project-1', key: 'OWN', value: 'own' })

    await env.removeProject('project-1')

    expect(await env.spawnEnv('project-1')).toEqual({ TOKEN: 'dummy' })
    expect((await env.getGlobal()).secrets).toEqual([{ key: 'TOKEN' }])
  })

  it('ignores global secrets this machine cannot decrypt, warning without values', async () => {
    await service().setGlobalSecret({ key: 'TOKEN', value: 'dummy-global' })
    const warnings: unknown[][] = []
    const elsewhere = service({
      safeStorage: {
        ...safeStorage,
        decryptString: () => {
          throw new Error('dummy-global cannot be decrypted')
        }
      },
      warn: (...args) => warnings.push(args)
    })
    await elsewhere.setOverrides({ projectId: 'project-1', entries: [{ key: 'A', value: '1' }] })

    expect(await elsewhere.spawnEnv('project-1')).toEqual({ A: '1' })
    expect(warnings).toHaveLength(1)
    expect(JSON.stringify(warnings)).toContain('global secrets')
    expect(JSON.stringify(warnings)).not.toMatch(/dummy/)
  })

  it('drops the global secrets too when either project half cannot be read', async () => {
    const userData = join(root, 'userData')
    const store = createProjectEnvStore({ directory: userData, safeStorage })
    const globalSecrets = createGlobalSecretsStore({ directory: userData, safeStorage })
    await globalSecrets.setSecret('TOKEN', 'dummy-global')
    await store.writeOverrides('project-1', [{ key: 'A', value: 'dummy-override' }])
    await store.setSecret('project-1', 'TOKEN', 'dummy-own')
    const failure = (): Promise<never> => Promise.reject(new Error('EACCES: dummy-secret-value'))

    for (const broken of [
      { ...store, readSecrets: failure },
      { ...store, readOverrides: failure }
    ]) {
      const warnings: unknown[][] = []
      const env = createProjectEnvService({
        resolveProject: async () => ({ workspaceRoot: project }),
        store: broken,
        globalSecrets,
        runCommand: fakeGit,
        warn: (...args) => warnings.push(args)
      })

      expect(await env.spawnEnv('project-1')).toEqual({})
      expect(warnings).toHaveLength(1)
      expect(JSON.stringify(warnings)).not.toMatch(/dummy|EACCES/)
    }
  })

  it('spawns with the project environment when global secrets cannot be read', async () => {
    const userData = join(root, 'userData')
    const store = createProjectEnvStore({ directory: userData, safeStorage })
    const warnings: unknown[][] = []
    const env = createProjectEnvService({
      resolveProject: async () => ({ workspaceRoot: project }),
      store,
      globalSecrets: {
        ...createGlobalSecretsStore({ directory: userData, safeStorage }),
        readSecrets: () => Promise.reject(new Error('EACCES: dummy-secret-value'))
      },
      runCommand: fakeGit,
      warn: (...args) => warnings.push(args)
    })
    await store.writeOverrides('project-1', [{ key: 'A', value: '1' }])
    await store.setSecret('project-1', 'B', '2')

    expect(await env.spawnEnv('project-1')).toEqual({ A: '1', B: '2' })
    expect(warnings).toHaveLength(1)
    expect(JSON.stringify(warnings)).not.toMatch(/dummy|EACCES/)
  })
})
