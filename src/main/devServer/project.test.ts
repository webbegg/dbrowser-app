import { describe, expect, it } from 'vitest'

import { inspectProject, needsInstall, type ProjectDeps } from './project'

interface FixtureOptions {
  // Map of absolute path -> file content; directories are derived from entries.
  files?: Record<string, string>
  dirs?: string[]
  links?: Record<string, string>
}

const VITE_PKG = JSON.stringify({
  name: 'web',
  devDependencies: { vite: '^7.0.0' },
  scripts: { dev: 'vite' }
})

function createDeps(options: FixtureOptions = {}): ProjectDeps {
  const files = options.files ?? {}
  const dirs = new Set(options.dirs ?? [])
  const entries = (dir: string): string[] =>
    [...Object.keys(files), ...dirs]
      .filter((p) => p.startsWith(dir + '/') && !p.slice(dir.length + 1).includes('/'))
      .map((p) => p.slice(dir.length + 1))
  return {
    async realpath(p) {
      return options.links?.[p] ?? p
    },
    async readFile(p) {
      const data = files[p]
      if (data === undefined) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      return data
    },
    async exists(p) {
      return p in files || dirs.has(p)
    },
    async readdir(p) {
      return entries(p)
    }
  }
}

describe('inspectProject', () => {
  it('reads a vite repo root, with cwd = the project folder', async () => {
    const deps = createDeps({ files: { '/repo/package.json': VITE_PKG }, dirs: ['/repo/.git'] })
    const result = await inspectProject('/repo', deps)
    expect(result).toEqual({
      ok: true,
      project: {
        dir: '/repo',
        repoRoot: '/repo',
        name: 'web',
        packageManager: 'npm',
        script: 'dev',
        install: { command: 'npm', args: ['install'] },
        dev: { command: 'npm', args: ['run', 'dev'] },
        needsInstall: true
      }
    })
  })

  it('rejects a relative directory before reading anything', async () => {
    const result = await inspectProject('apps/web', createDeps())
    expect(result).toMatchObject({ ok: false, code: 'NO_PACKAGE_JSON' })
  })

  it('uses the realpath of a symlinked directory as the project key', async () => {
    const deps = createDeps({
      links: { '/link/web': '/repo/apps/web' },
      files: { '/repo/apps/web/package.json': VITE_PKG }
    })
    const result = await inspectProject('/link/web', deps)
    expect(result).toMatchObject({ ok: true, project: { dir: '/repo/apps/web' } })
  })

  it('reports NO_PACKAGE_JSON for a subfolder even if the repo root has one', async () => {
    const deps = createDeps({ files: { '/repo/package.json': VITE_PKG }, dirs: ['/repo/.git'] })
    const result = await inspectProject('/repo/apps/web', deps)
    expect(result).toMatchObject({ ok: false, code: 'NO_PACKAGE_JSON' })
  })

  it('reports INVALID_PACKAGE_JSON for malformed JSON', async () => {
    const deps = createDeps({ files: { '/repo/package.json': '{ nope' } })
    const result = await inspectProject('/repo', deps)
    expect(result).toMatchObject({ ok: false, code: 'INVALID_PACKAGE_JSON' })
  })

  it('propagates detect errors with a message', async () => {
    const deps = createDeps({
      files: { '/repo/package.json': JSON.stringify({ dependencies: { next: '1' } }) }
    })
    const result = await inspectProject('/repo', deps)
    expect(result).toMatchObject({ ok: false, code: 'NOT_VITE' })
    if (!result.ok) expect(result.message.length).toBeGreaterThan(0)
  })

  it('finds the repo root of a subfolder by its .git entry', async () => {
    const deps = createDeps({
      files: {
        '/repo/apps/web/package.json': VITE_PKG,
        '/repo/.git': 'gitdir: ../.git/worktrees/x'
      }
    })
    const result = await inspectProject('/repo/apps/web', deps)
    expect(result).toMatchObject({
      ok: true,
      project: { dir: '/repo/apps/web', repoRoot: '/repo' }
    })
  })

  it('finds a lockfile at the repo root from a subfolder', async () => {
    const deps = createDeps({
      files: { '/repo/apps/web/package.json': VITE_PKG, '/repo/pnpm-lock.yaml': '' },
      dirs: ['/repo/.git']
    })
    const result = await inspectProject('/repo/apps/web', deps)
    expect(result).toMatchObject({ ok: true, project: { packageManager: 'pnpm' } })
  })

  it('stops the lockfile walk at the nearest directory that has one', async () => {
    const deps = createDeps({
      files: {
        '/repo/apps/web/package.json': VITE_PKG,
        '/repo/apps/pnpm-lock.yaml': '',
        '/repo/package-lock.json': ''
      },
      dirs: ['/repo/.git']
    })
    const result = await inspectProject('/repo/apps/web', deps)
    expect(result).toMatchObject({ ok: true, project: { packageManager: 'pnpm' } })
  })

  it('ignores lockfiles above the repo root', async () => {
    const deps = createDeps({
      files: { '/home/me/repo/package.json': VITE_PKG, '/home/me/pnpm-lock.yaml': '' },
      dirs: ['/home/me/repo/.git']
    })
    const result = await inspectProject('/home/me/repo', deps)
    expect(result).toMatchObject({ ok: true, project: { packageManager: 'npm' } })
  })

  it('only searches the folder itself outside a git repository', async () => {
    const deps = createDeps({
      files: { '/work/site/package.json': VITE_PKG, '/work/pnpm-lock.yaml': '' }
    })
    const result = await inspectProject('/work/site', deps)
    expect(result).toMatchObject({
      ok: true,
      project: { repoRoot: '/work/site', packageManager: 'npm' }
    })
  })

  it('lets the packageManager field beat the lockfile', async () => {
    const pkg = JSON.stringify({
      devDependencies: { vite: '7' },
      scripts: { dev: 'vite' },
      packageManager: 'pnpm@9.1.0'
    })
    const deps = createDeps({ files: { '/repo/package.json': pkg, '/repo/package-lock.json': '' } })
    const result = await inspectProject('/repo', deps)
    expect(result).toMatchObject({ ok: true, project: { packageManager: 'pnpm' } })
  })

  it.each([
    ['bun.lock', 'bun'],
    ['yarn.lock', 'yarn']
  ])('supports %s', async (lockfile, packageManager) => {
    const deps = createDeps({
      files: { '/repo/package.json': VITE_PKG, [`/repo/${lockfile}`]: '' }
    })
    const result = await inspectProject('/repo', deps)
    expect(result).toMatchObject({
      ok: true,
      project: {
        packageManager,
        install: { command: packageManager, args: ['install'] },
        dev: { command: packageManager, args: ['run', 'dev'] }
      }
    })
  })

  it('falls back to the folder basename when package.json has no name', async () => {
    const pkg = JSON.stringify({ devDependencies: { vite: '7' }, scripts: { dev: 'vite' } })
    const deps = createDeps({ files: { '/repo/apps/site/package.json': pkg } })
    const result = await inspectProject('/repo/apps/site', deps)
    expect(result).toMatchObject({ ok: true, project: { name: 'site' } })
  })

  it('reports needsInstall false when node_modules exists in the project folder', async () => {
    const deps = createDeps({
      files: { '/repo/package.json': VITE_PKG },
      dirs: ['/repo/node_modules']
    })
    const result = await inspectProject('/repo', deps)
    expect(result).toMatchObject({ ok: true, project: { needsInstall: false } })
  })

  it('ignores node_modules in ancestors (literal rule)', async () => {
    const deps = createDeps({
      files: { '/repo/apps/web/package.json': VITE_PKG },
      dirs: ['/repo/node_modules', '/repo/.git']
    })
    const result = await inspectProject('/repo/apps/web', deps)
    expect(result).toMatchObject({ ok: true, project: { needsInstall: true } })
  })

  it('reports a missing folder as NO_PACKAGE_JSON', async () => {
    const deps = createDeps()
    deps.realpath = async () => {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    }
    const result = await inspectProject('/gone', deps)
    expect(result).toMatchObject({ ok: false, code: 'NO_PACKAGE_JSON' })
  })
})

describe('needsInstall', () => {
  it('is true when node_modules is missing and false when present', async () => {
    expect(await needsInstall('/repo', createDeps())).toBe(true)
    expect(await needsInstall('/repo', createDeps({ dirs: ['/repo/node_modules'] }))).toBe(false)
  })
})
