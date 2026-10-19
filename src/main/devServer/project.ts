/**
 * Reads how a project folder runs: its package.json, the lockfile that
 * decides the package manager (searched from the folder up to the repo
 * root) and whether `node_modules` is installed. The repo root is the
 * nearest ancestor with a `.git` entry; outside a repository only the folder
 * itself is searched.
 */
import * as nodeFs from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'

import { detectProject, type ProjectErrorCode, type ProjectPlan } from './detect'

export interface ProjectDeps {
  realpath(path: string): Promise<string>
  readFile(path: string): Promise<string>
  exists(path: string): Promise<boolean>
  readdir(path: string): Promise<string[]>
}

export interface InspectedProject extends ProjectPlan {
  /** Realpath of the project folder: the cwd of its commands and its trust key. */
  readonly dir: string
  readonly repoRoot: string
}

export type InspectProjectResult =
  | { readonly ok: true; readonly project: InspectedProject }
  | { readonly ok: false; readonly code: ProjectErrorCode; readonly message: string }

const KNOWN_LOCKFILES = [
  'pnpm-lock.yaml',
  'yarn.lock',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'bun.lock',
  'bun.lockb'
]

const ERROR_MESSAGES: Record<ProjectErrorCode, string> = {
  NO_PACKAGE_JSON: 'No package.json found in the project folder.',
  INVALID_PACKAGE_JSON: 'package.json is not valid JSON.',
  NOT_VITE: 'The project does not list vite in dependencies or devDependencies.',
  NO_DEV_SCRIPT: 'No dev, serve or start script found in package.json.'
}

export const nodeProjectDeps: ProjectDeps = {
  realpath: (path) => nodeFs.realpath(path),
  readFile: (path) => nodeFs.readFile(path, 'utf8'),
  exists: (path) =>
    nodeFs.access(path).then(
      () => true,
      () => false
    ),
  readdir: (path) => nodeFs.readdir(path)
}

function fail(code: ProjectErrorCode): InspectProjectResult {
  return { ok: false, code, message: ERROR_MESSAGES[code] }
}

function readPackageManagerField(pkg: unknown): string | undefined {
  if (typeof pkg !== 'object' || pkg === null) return undefined
  const value = (pkg as Record<string, unknown>).packageManager
  return typeof value === 'string' ? value : undefined
}

export function needsInstall(dir: string, deps: Pick<ProjectDeps, 'exists'>): Promise<boolean> {
  return deps.exists(join(dir, 'node_modules')).then((present) => !present)
}

/** The nearest directory from `dir` up with a `.git` entry (a folder, or a worktree's file). */
async function findRepoRoot(
  dir: string,
  deps: Pick<ProjectDeps, 'exists'>
): Promise<string | null> {
  let current = dir
  for (;;) {
    if (await deps.exists(join(current, '.git'))) return current
    const parent = dirname(current)
    if (parent === current) return null
    current = parent
  }
}

/** Walks from dir up to repoRoot (inclusive) and returns the lockfiles of the first dir having any. */
async function findLockfiles(
  dir: string,
  repoRoot: string,
  deps: Pick<ProjectDeps, 'readdir'>
): Promise<string[]> {
  let current = dir
  for (;;) {
    const found = (await deps.readdir(current).catch(() => [] as string[])).filter((name) =>
      KNOWN_LOCKFILES.includes(name)
    )
    if (found.length > 0) return found
    const parent = dirname(current)
    if (current === repoRoot || parent === current) return []
    current = parent
  }
}

export async function inspectProject(
  rawDir: string,
  deps: ProjectDeps = nodeProjectDeps
): Promise<InspectProjectResult> {
  if (!isAbsolute(rawDir)) return fail('NO_PACKAGE_JSON')

  let dir: string
  try {
    dir = await deps.realpath(rawDir)
  } catch {
    return fail('NO_PACKAGE_JSON')
  }

  let raw: string
  try {
    raw = await deps.readFile(join(dir, 'package.json'))
  } catch {
    return fail('NO_PACKAGE_JSON')
  }
  let pkg: unknown
  try {
    pkg = JSON.parse(raw)
  } catch {
    return fail('INVALID_PACKAGE_JSON')
  }

  const repoRoot = (await findRepoRoot(dir, deps)) ?? dir
  const detected = detectProject({
    pkg,
    lockHints: {
      lockfiles: await findLockfiles(dir, repoRoot, deps),
      packageManagerField: readPackageManagerField(pkg)
    },
    nodeModulesPresent: !(await needsInstall(dir, deps))
  })
  if (!detected.ok) return fail(detected.code)

  return {
    ok: true,
    project: { ...detected.plan, name: detected.plan.name || basename(dir), dir, repoRoot }
  }
}
