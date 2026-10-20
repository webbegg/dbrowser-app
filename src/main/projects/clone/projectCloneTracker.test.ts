import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ProjectCloneSnapshot } from '@shared/contracts/projectClone'
import type { GitCloneExit, GitCloneRequest, GitCloneRunner } from './gitCloneRunner'
import {
  createProjectCloneTracker,
  type ProjectCloneTracker,
  type ProjectCloneTrackerOptions
} from './projectCloneTracker'

interface FakeRun {
  readonly request: GitCloneRequest
  readonly kill: ReturnType<typeof vi.fn<() => void>>
  emit(line: string): void
  exit(code: number): void
  fail(error: Error): void
}

let root: string
let runs: FakeRun[]
let runner: GitCloneRunner
let addProject: ReturnType<typeof vi.fn<ProjectCloneTrackerOptions['addProject']>>

function createFakeRunner(): GitCloneRunner {
  return (request) => {
    let settle: (exit: GitCloneExit) => void = () => undefined
    let reject: (error: Error) => void = () => undefined
    const exit = new Promise<GitCloneExit>((resolve, rejectExit) => {
      settle = resolve
      reject = rejectExit
    })
    const run: FakeRun = {
      request,
      kill: vi.fn<() => void>(() => settle({ code: null, signal: 'SIGTERM' })),
      emit: (line) => request.onStderrLine(line),
      exit: (code) => settle({ code, signal: null }),
      fail: (error) => reject(error)
    }
    runs.push(run)
    return { exit, kill: run.kill }
  }
}

function tracker(overrides: Partial<ProjectCloneTrackerOptions> = {}): ProjectCloneTracker {
  let id = 0
  return createProjectCloneTracker({
    addProject,
    runGitClone: runner,
    gitEnv: () => ({ PATH: '/usr/bin' }),
    homeDirectory: root,
    now: () => new Date('2026-10-14T12:00:00.000Z'),
    createId: () => `clone-${++id}`,
    progressThrottleMs: 0,
    discardRetryDelayMs: 0,
    ...overrides
  })
}

async function waitForRun(count = 1): Promise<FakeRun> {
  await vi.waitFor(() => expect(runs).toHaveLength(count))
  return runs[count - 1]!
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'dbrowser-clone-tracker-'))
  await mkdir(join(root, 'projects'))
  runs = []
  runner = createFakeRunner()
  addProject = vi.fn(async (workspaceRoot: string) => ({
    created: true,
    project: {
      id: 'project-1',
      title: 'app',
      workspaceRoot,
      createdAt: '2026-10-14T12:00:00.000Z',
      lastOpenedAt: '2026-10-14T12:00:00.000Z'
    }
  }))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('createProjectCloneTracker', () => {
  it('runs git clone --progress in the parent folder without a terminal prompt', async () => {
    let gitReady: () => void = () => undefined
    const clones = tracker({ gitReady: new Promise<void>((resolve) => (gitReady = resolve)) })

    const snapshot = await clones.start({
      remoteUrl: 'https://user:s3cret@github.com/octocat/app.git',
      parentPath: '~/projects'
    })

    expect(snapshot).toMatchObject({
      cloneId: 'clone-1',
      remoteUrl: 'https://github.com/octocat/app.git',
      destinationPath: join(root, 'projects', 'app'),
      phase: 'running',
      stage: 'connecting',
      projectId: null
    })
    // The login-shell PATH comes first.
    await Promise.resolve()
    expect(runs).toHaveLength(0)
    gitReady()

    const run = await waitForRun()
    expect(run.request).toMatchObject({
      cwd: join(root, 'projects'),
      args: ['clone', '--progress', '--', 'https://user:s3cret@github.com/octocat/app.git', 'app']
    })
    expect(run.request.env).toMatchObject({
      PATH: '/usr/bin',
      GIT_TERMINAL_PROMPT: '0',
      GIT_PROGRESS_DELAY: '0',
      LC_ALL: 'C'
    })
  })

  it('expands owner/repo shorthand before cloning', async () => {
    const clones = tracker()
    await clones.start({ remoteUrl: 'octocat/hello-world', parentPath: join(root, 'projects') })
    const run = await waitForRun()
    expect(run.request.args.slice(-2)).toEqual([
      'https://github.com/octocat/hello-world.git',
      'hello-world'
    ])
  })

  it('publishes progress snapshots, then adds the cloned folder as a project', async () => {
    const clones = tracker()
    const published: ProjectCloneSnapshot[][] = []
    clones.subscribe((snapshots) => published.push(snapshots))

    await clones.start({ remoteUrl: 'octocat/app', parentPath: join(root, 'projects') })
    const run = await waitForRun()
    run.emit("Cloning into 'app'...")
    run.emit('Receiving objects:  40% (4/10), 1.00 MiB | 2.00 MiB/s')
    expect(clones.list()[0]).toMatchObject({
      stage: 'receiving',
      percent: 40,
      detail: '1.00 MiB | 2.00 MiB/s'
    })
    run.exit(0)
    await clones.whenSettled('clone-1')

    expect(addProject).toHaveBeenCalledWith(join(root, 'projects', 'app'))
    expect(clones.list()[0]).toMatchObject({
      phase: 'done',
      percent: 100,
      projectId: 'project-1',
      endedAt: '2026-10-14T12:00:00.000Z',
      error: null
    })
    expect(published.map((snapshots) => snapshots[0]?.phase)).toEqual([
      'running',
      'running',
      'done'
    ])
    const sequences = published.map((snapshots) => snapshots[0]!.sequence)
    expect([...sequences].sort((a, b) => a - b)).toEqual(sequences)
  })

  it('throttles progress redraws into periodic snapshots', async () => {
    vi.useFakeTimers()
    try {
      const clones = tracker({ progressThrottleMs: 100 })
      const published: ProjectCloneSnapshot[][] = []
      clones.subscribe((snapshots) => published.push(snapshots))
      await clones.start({ remoteUrl: 'octocat/app', parentPath: join(root, 'projects') })
      const run = await waitForRun()
      const before = published.length
      for (let percent = 1; percent <= 50; percent += 1) {
        run.emit(`Receiving objects:  ${percent}% (${percent}/100)`)
      }
      expect(published.length).toBe(before)
      await vi.advanceTimersByTimeAsync(100)
      expect(published.length).toBe(before + 1)
      expect(published.at(-1)?.[0]?.percent).toBe(50)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports the last four lines of git output, without credentials, on failure', async () => {
    const clones = tracker()
    await clones.start({ remoteUrl: 'octocat/app', parentPath: join(root, 'projects') })
    const run = await waitForRun()
    for (const line of [
      "Cloning into 'app'...",
      'remote: Enumerating objects: 10, done.',
      'hint: one',
      'hint: two',
      'fatal: early EOF',
      "fatal: unable to access 'https://user:s3c@ret@github.com/octocat/app.git/': could not resolve host"
    ]) {
      run.emit(line)
    }
    run.exit(128)
    await clones.whenSettled('clone-1')

    expect(clones.list()[0]).toMatchObject({
      phase: 'failed',
      error:
        "hint: one hint: two fatal: early EOF fatal: unable to access 'https://github.com/octocat/app.git/': could not resolve host"
    })
    expect(addProject).not.toHaveBeenCalled()
  })

  it('falls back to a generic message when git says nothing', async () => {
    const clones = tracker()
    await clones.start({ remoteUrl: 'octocat/app', parentPath: join(root, 'projects') })
    ;(await waitForRun()).exit(128)
    await clones.whenSettled('clone-1')
    expect(clones.list()[0]?.error).toBe('The repository could not be cloned.')
  })

  it('says Git is not installed when the git binary is missing', async () => {
    const clones = tracker()
    await clones.start({ remoteUrl: 'octocat/app', parentPath: join(root, 'projects') })
    ;(await waitForRun()).fail(Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' }))
    await clones.whenSettled('clone-1')
    expect(clones.list()[0]).toMatchObject({
      phase: 'failed',
      error: 'Git is not installed. Install Git and try again.'
    })
  })

  it('cancels by killing git and removing the folder the clone created', async () => {
    const clones = tracker()
    await clones.start({ remoteUrl: 'octocat/app', parentPath: join(root, 'projects') })
    const run = await waitForRun()
    // Git has started writing the checkout.
    await mkdir(join(root, 'projects', 'app', '.git'), { recursive: true })
    await writeFile(join(root, 'projects', 'app', 'README.md'), 'half')

    await expect(clones.cancel('clone-1')).resolves.toBe(true)

    expect(run.kill).toHaveBeenCalledTimes(1)
    expect(clones.list()[0]).toMatchObject({ phase: 'cancelled', error: null })
    expect(await readdir(join(root, 'projects'))).toEqual([])
    expect(addProject).not.toHaveBeenCalled()
  })

  it('keeps an empty destination that existed before the clone, emptied', async () => {
    await mkdir(join(root, 'projects', 'app'))
    const clones = tracker()
    await clones.start({ remoteUrl: 'octocat/app', parentPath: join(root, 'projects') })
    await waitForRun()
    await mkdir(join(root, 'projects', 'app', '.git'))

    await clones.cancel('clone-1')

    expect(await readdir(join(root, 'projects', 'app'))).toEqual([])
  })

  it('keeps a complete checkout when git finished before the cancel landed', async () => {
    const clones = tracker()
    await clones.start({ remoteUrl: 'octocat/app', parentPath: join(root, 'projects') })
    const run = await waitForRun()
    await mkdir(join(root, 'projects', 'app', '.git'), { recursive: true })
    run.exit(0)

    await clones.cancel('clone-1')

    expect(clones.list()[0]?.phase).toBe('done')
    expect(await readdir(join(root, 'projects', 'app'))).toEqual(['.git'])
  })

  it('retries a failed clone with the same request', async () => {
    const clones = tracker()
    await clones.start({
      remoteUrl: 'https://user:s3cret@github.com/octocat/app.git',
      parentPath: join(root, 'projects')
    })
    ;(await waitForRun()).exit(128)
    await clones.whenSettled('clone-1')

    await expect(clones.retry('clone-1')).resolves.toBe(true)
    expect(clones.list()[0]).toMatchObject({ phase: 'running', stage: 'connecting', error: null })
    const second = await waitForRun(2)
    expect(second.request.args).toEqual(runs[0]!.request.args)
    second.exit(0)
    await clones.whenSettled('clone-1')
    expect(clones.list()[0]).toMatchObject({ phase: 'done', projectId: 'project-1' })
  })

  it('only retries clones that failed or were cancelled', async () => {
    const clones = tracker()
    await clones.start({ remoteUrl: 'octocat/app', parentPath: join(root, 'projects') })
    await expect(clones.retry('clone-1')).resolves.toBe(false)
    await expect(clones.retry('unknown')).resolves.toBe(false)
    await expect(clones.cancel('unknown')).resolves.toBe(false)
  })

  it('adds the project again on retry when only adding it failed', async () => {
    addProject.mockRejectedValueOnce(new Error('disk full'))
    const clones = tracker()
    await clones.start({ remoteUrl: 'octocat/app', parentPath: join(root, 'projects') })
    await mkdir(join(root, 'projects', 'app', '.git'), { recursive: true })
    ;(await waitForRun()).exit(0)
    await clones.whenSettled('clone-1')
    expect(clones.list()[0]).toMatchObject({
      phase: 'failed',
      error: `Cloned into ${join(root, 'projects', 'app')}, but it could not be added as a project: disk full`
    })
    // The complete checkout is never discarded.
    expect(await readdir(join(root, 'projects', 'app'))).toEqual(['.git'])

    await clones.retry('clone-1')
    await clones.whenSettled('clone-1')
    expect(runs).toHaveLength(1)
    expect(clones.list()[0]).toMatchObject({ phase: 'done', projectId: 'project-1' })
  })

  it('rejects before cloning when the destination is not empty', async () => {
    await mkdir(join(root, 'projects', 'app'))
    await writeFile(join(root, 'projects', 'app', 'notes.txt'), 'mine')
    const clones = tracker()
    await expect(
      clones.start({ remoteUrl: 'octocat/app', parentPath: join(root, 'projects') })
    ).rejects.toThrow(
      `Destination already exists and is not empty: ${join(root, 'projects', 'app')}`
    )
    expect(clones.list()).toEqual([])
    expect(runs).toHaveLength(0)
  })

  it('rejects a missing parent folder and an invalid URL', async () => {
    const clones = tracker()
    await expect(
      clones.start({ remoteUrl: 'octocat/app', parentPath: join(root, 'missing') })
    ).rejects.toThrow(`Folder does not exist: ${join(root, 'missing')}`)
    await expect(
      clones.start({ remoteUrl: 'not a url', parentPath: join(root, 'projects') })
    ).rejects.toThrow('A clone URL cannot contain spaces.')
    await expect(
      clones.start({ remoteUrl: '', parentPath: join(root, 'projects') })
    ).rejects.toThrow('Enter a Git clone URL.')
  })

  it('claims the destination while a retry prepares it, so a new clone cannot race it', async () => {
    const clones = tracker()
    await clones.start({ remoteUrl: 'octocat/app', parentPath: join(root, 'projects') })
    ;(await waitForRun()).exit(128)
    await clones.whenSettled('clone-1')

    const racingStart = clones.start({ remoteUrl: 'other/app', parentPath: join(root, 'projects') })
    const retry = clones.retry('clone-1')

    await expect(racingStart).rejects.toThrow(
      'A clone into this destination is already in progress.'
    )
    await expect(retry).resolves.toBe(true)
    await waitForRun(2)
    expect(runs).toHaveLength(2)
  })

  it('refuses a second clone into a destination that is being cloned', async () => {
    const clones = tracker()
    await clones.start({ remoteUrl: 'octocat/app', parentPath: join(root, 'projects') })
    await expect(
      clones.start({ remoteUrl: 'other/app', parentPath: join(root, 'projects') })
    ).rejects.toThrow('A clone into this destination is already in progress.')
  })

  it('dismisses finished clones but never a running one', async () => {
    const clones = tracker()
    await clones.start({ remoteUrl: 'octocat/app', parentPath: join(root, 'projects') })
    expect(clones.dismiss('clone-1')).toBe(false)
    ;(await waitForRun()).exit(128)
    await clones.whenSettled('clone-1')
    expect(clones.dismiss('clone-1')).toBe(true)
    expect(clones.list()).toEqual([])
  })

  it('drops a done clone after the retention window', async () => {
    vi.useFakeTimers()
    try {
      const clones = tracker({ doneRetentionMs: 1_000 })
      await clones.start({ remoteUrl: 'octocat/app', parentPath: join(root, 'projects') })
      ;(await waitForRun()).exit(0)
      await clones.whenSettled('clone-1')
      expect(clones.list()).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(clones.list()).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('kills running clones on dispose', async () => {
    const clones = tracker()
    await clones.start({ remoteUrl: 'octocat/app', parentPath: join(root, 'projects') })
    const run = await waitForRun()
    clones.dispose()
    expect(run.kill).toHaveBeenCalledTimes(1)
  })
})
