/**
 * Pure Vite project detection: no filesystem or process access. Commands
 * are built from fixed tokens (a package manager and a script name), never
 * from package.json text.
 */
import type {
  DevServerPackageManager,
  DevServerProjectErrorCode,
  DevServerScript
} from '@shared/contracts/devServer'

export type PackageManager = DevServerPackageManager
export type DevScript = DevServerScript
export type ProjectErrorCode = DevServerProjectErrorCode

export interface CommandSpec {
  readonly command: PackageManager
  readonly args: readonly string[]
}

export interface DetectInput {
  /** Parsed package.json. */
  readonly pkg: unknown
  /** Lockfiles of the nearest directory having any, searched up to the repo root. */
  readonly lockHints: {
    readonly lockfiles: readonly string[]
    readonly packageManagerField?: string
  }
  readonly nodeModulesPresent: boolean
}

export interface ProjectPlan {
  readonly name: string
  readonly packageManager: PackageManager
  readonly script: DevScript
  readonly install: CommandSpec
  readonly dev: CommandSpec
  readonly needsInstall: boolean
}

export type DetectResult =
  | { readonly ok: true; readonly plan: ProjectPlan }
  | { readonly ok: false; readonly code: ProjectErrorCode }

// Only these exact script names are ever run; script bodies are never read.
const SCRIPT_PRIORITY: readonly DevScript[] = ['dev', 'serve', 'start']

// yarn.lock comes last: a repo with another lockfile next to it is run with that one.
const LOCKFILE_PRIORITY: ReadonlyArray<[string[], PackageManager]> = [
  [['pnpm-lock.yaml'], 'pnpm'],
  [['bun.lock', 'bun.lockb'], 'bun'],
  [['package-lock.json', 'npm-shrinkwrap.json'], 'npm'],
  [['yarn.lock'], 'yarn']
]
const SUPPORTED_PACKAGE_MANAGERS: readonly string[] = ['npm', 'pnpm', 'bun', 'yarn']
/** Every lockfile name the detection knows. */
export const KNOWN_LOCKFILES: readonly string[] = LOCKFILE_PRIORITY.flatMap(([files]) => files)

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasOwnString(record: unknown, key: string): boolean {
  return isRecord(record) && Object.hasOwn(record, key) && typeof record[key] === 'string'
}

function hasVite(pkg: Record<string, unknown>): boolean {
  return ['dependencies', 'devDependencies'].some((field) => hasOwnString(pkg[field], 'vite'))
}

function pickScript(pkg: Record<string, unknown>): DevScript | null {
  return SCRIPT_PRIORITY.find((name) => hasOwnString(pkg.scripts, name)) ?? null
}

/** The declared `packageManager`, else the lockfile, else `null` (undecided). */
function detectPackageManager(hints: DetectInput['lockHints']): PackageManager | null {
  const declared = hints.packageManagerField?.split('@')[0]
  if (declared && SUPPORTED_PACKAGE_MANAGERS.includes(declared)) return declared as PackageManager

  for (const [files, pm] of LOCKFILE_PRIORITY) {
    if (files.some((file) => hints.lockfiles.includes(file))) return pm
  }
  return null
}

/** The command line a spec runs, e.g. `pnpm run dev`. */
export function formatCommand(spec: CommandSpec): string {
  return [spec.command, ...spec.args].join(' ')
}

export function detectProject(input: DetectInput): DetectResult {
  const { pkg } = input
  if (!isRecord(pkg)) return { ok: false, code: 'INVALID_PACKAGE_JSON' }
  if (!hasVite(pkg)) return { ok: false, code: 'NOT_VITE' }

  const script = pickScript(pkg)
  if (!script) return { ok: false, code: 'NO_DEV_SCRIPT' }

  const packageManager = detectPackageManager(input.lockHints) ?? 'npm'
  return {
    ok: true,
    plan: {
      name: typeof pkg.name === 'string' ? pkg.name : '',
      packageManager,
      script,
      install: { command: packageManager, args: ['install'] },
      dev: { command: packageManager, args: ['run', script] },
      needsInstall: !input.nodeModulesPresent
    }
  }
}
