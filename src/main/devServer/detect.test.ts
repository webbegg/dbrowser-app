import { describe, expect, it } from 'vitest'
import {
  detectProject,
  formatCommand,
  KNOWN_LOCKFILES,
  type DetectInput,
  type ProjectErrorCode,
  type ProjectPlan
} from './detect'

function input(overrides: Partial<DetectInput> = {}): DetectInput {
  return {
    pkg: { name: 'demo', devDependencies: { vite: '^7.0.0' }, scripts: { dev: 'vite' } },
    lockHints: { lockfiles: [] },
    nodeModulesPresent: true,
    ...overrides
  }
}

function ok(i: DetectInput): ProjectPlan {
  const result = detectProject(i)
  if (!result.ok) throw new Error(`expected ok, got ${result.code}`)
  return result.plan
}

function code(i: DetectInput): ProjectErrorCode {
  const result = detectProject(i)
  if (result.ok) throw new Error('expected an error')
  return result.code
}

describe('vite detection', () => {
  it('accepts vite in devDependencies', () => {
    expect(ok(input()).name).toBe('demo')
  })

  it('accepts vite in dependencies', () => {
    const pkg = { dependencies: { vite: '^7.0.0' }, scripts: { dev: 'vite' } }
    expect(ok(input({ pkg })).script).toBe('dev')
  })

  it('rejects a project without vite', () => {
    const pkg = { dependencies: { next: '15.0.0' }, scripts: { dev: 'next dev' } }
    expect(code(input({ pkg }))).toBe('NOT_VITE')
  })

  it.each([null, 'text', 42, [], undefined])('rejects a non-object package.json (%s)', (pkg) => {
    expect(code(input({ pkg }))).toBe('INVALID_PACKAGE_JSON')
  })
})

describe('script selection', () => {
  const withScripts = (scripts: Record<string, string>): Record<string, unknown> => ({
    devDependencies: { vite: '^7.0.0' },
    scripts
  })

  it('prefers dev over serve and start', () => {
    const pkg = withScripts({ start: 'a', serve: 'b', dev: 'c' })
    expect(ok(input({ pkg })).dev.args).toEqual(['run', 'dev'])
  })

  it('falls back to serve before start', () => {
    const pkg = withScripts({ start: 'a', serve: 'b' })
    expect(ok(input({ pkg })).dev.args).toEqual(['run', 'serve'])
  })

  it('falls back to start when it is the only script', () => {
    const pkg = withScripts({ start: 'a' })
    const plan = ok(input({ pkg }))
    expect(plan.script).toBe('start')
    expect(plan.dev.args).toEqual(['run', 'start'])
  })

  it('returns NO_DEV_SCRIPT when none of the three exist', () => {
    expect(code(input({ pkg: withScripts({ build: 'vite build' }) }))).toBe('NO_DEV_SCRIPT')
  })

  it('returns NO_DEV_SCRIPT when scripts is missing', () => {
    expect(code(input({ pkg: { devDependencies: { vite: '^7.0.0' } } }))).toBe('NO_DEV_SCRIPT')
  })

  it('ignores script keys that merely contain shell metacharacters', () => {
    const pkg = withScripts({ 'dev; rm -rf /': 'x', 'dev && start': 'y', 'start ': 'z' })
    expect(code(input({ pkg }))).toBe('NO_DEV_SCRIPT')
  })

  it('never builds args from package.json text', () => {
    const pkg = withScripts({ dev: 'rm -rf / && vite' })
    expect(ok(input({ pkg })).dev).toEqual({ command: 'npm', args: ['run', 'dev'] })
  })
})

describe('package manager detection', () => {
  it('defaults to npm without hints', () => {
    const plan = ok(input())
    expect(plan.packageManager).toBe('npm')
    expect(plan.install).toEqual({ command: 'npm', args: ['install'] })
  })

  it.each([
    ['pnpm-lock.yaml', 'pnpm'],
    ['bun.lock', 'bun'],
    ['bun.lockb', 'bun'],
    ['package-lock.json', 'npm'],
    ['npm-shrinkwrap.json', 'npm'],
    ['yarn.lock', 'yarn']
  ])('maps %s to %s', (lockfile, pm) => {
    const plan = ok(input({ lockHints: { lockfiles: [lockfile] } }))
    expect(plan.packageManager).toBe(pm)
    expect(plan.install).toEqual({ command: pm, args: ['install'] })
    expect(plan.dev).toEqual({ command: pm, args: ['run', 'dev'] })
  })

  it('prefers pnpm over bun over npm lockfiles', () => {
    const all = { lockfiles: ['package-lock.json', 'bun.lock', 'pnpm-lock.yaml'] }
    expect(ok(input({ lockHints: all })).packageManager).toBe('pnpm')
    expect(
      ok(input({ lockHints: { lockfiles: ['package-lock.json', 'bun.lockb'] } })).packageManager
    ).toBe('bun')
  })

  it('lets a pnpm, bun or npm lockfile win over a coexisting yarn.lock', () => {
    const lockHints = { lockfiles: ['yarn.lock', 'package-lock.json'] }
    expect(ok(input({ lockHints })).packageManager).toBe('npm')
  })

  it('lets the packageManager field beat the lockfile', () => {
    const lockHints = { lockfiles: ['pnpm-lock.yaml'], packageManagerField: 'bun@1.1.0' }
    expect(ok(input({ lockHints })).packageManager).toBe('bun')
  })

  it('accepts a bare packageManager name with a hash suffix', () => {
    const lockHints = { lockfiles: [], packageManagerField: 'pnpm@9.1.0+sha512.abc' }
    expect(ok(input({ lockHints })).packageManager).toBe('pnpm')
  })

  it('ignores an unrecognised packageManager field and uses the lockfile', () => {
    const lockHints = { lockfiles: ['pnpm-lock.yaml'], packageManagerField: 'deno@2.0.0' }
    expect(ok(input({ lockHints })).packageManager).toBe('pnpm')
  })

  it.each([
    { lockfiles: ['yarn.lock'] },
    { lockfiles: [], packageManagerField: 'yarn@4.1.0' },
    { lockfiles: ['pnpm-lock.yaml'], packageManagerField: 'yarn@4.1.0' }
  ])('detects yarn projects (%j)', (lockHints) => {
    const plan = ok(input({ lockHints }))
    expect(plan.packageManager).toBe('yarn')
    expect(plan.install).toEqual({ command: 'yarn', args: ['install'] })
    expect(plan.dev).toEqual({ command: 'yarn', args: ['run', 'dev'] })
  })
})

describe('KNOWN_LOCKFILES', () => {
  it('lists every lockfile the detection maps', () => {
    expect([...KNOWN_LOCKFILES].sort()).toEqual([
      'bun.lock',
      'bun.lockb',
      'npm-shrinkwrap.json',
      'package-lock.json',
      'pnpm-lock.yaml',
      'yarn.lock'
    ])
  })
})

describe('formatCommand', () => {
  it('joins the command and its arguments', () => {
    expect(formatCommand({ command: 'pnpm', args: ['run', 'dev'] })).toBe('pnpm run dev')
  })
})

describe('install need', () => {
  it('is false when node_modules is present', () => {
    expect(ok(input({ nodeModulesPresent: true })).needsInstall).toBe(false)
  })

  it('is true when node_modules is missing', () => {
    expect(ok(input({ nodeModulesPresent: false })).needsInstall).toBe(true)
  })
})
