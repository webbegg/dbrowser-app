// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Login-shell environment hydration for the main process.
 *
 * A Finder-launched Electron app inherits launchd's minimal PATH, so CLIs
 * installed through Homebrew, npm, nvm, mise or `~/.local/bin` look missing.
 * This runs the user's login shell once (`-ilc`), prints the variables we need
 * between markers so rc-file banners cannot corrupt the parse, and merges the
 * result into `process.env` (shell PATH entries first, inherited extras kept).
 * macOS falls back to `launchctl getenv PATH`.
 *
 * Plain-TypeScript port of upstream `DesktopShellEnvironment` (POSIX path) and
 * the `listLoginShellCandidates` / `mergePathEntries` helpers from
 * `packages/shared/src/shell.ts`. Not ported: the Windows PowerShell probes and
 * known CLI directories (dbrowser skips hydration on Windows for now), and the
 * Linux D-Bus runtime-dir lookup.
 */
import { spawn } from 'node:child_process'
import * as NodeOS from 'node:os'

export type ShellEnvironmentProbe = 'login-shell' | 'launchctl-path'

export interface ShellCommandInput {
  readonly probe: ShellEnvironmentProbe
  readonly command: string
  readonly args: readonly string[]
  readonly timeoutMs: number
}

export interface ShellCommandResult {
  readonly stdout: string
  /** `null` when the command could not start or timed out. */
  readonly exitCode: number | null
}

/** Runs one probe command; must resolve (never reject), with `exitCode: null` on failure. */
export type RunShellCommand = (input: ShellCommandInput) => Promise<ShellCommandResult>

type EnvironmentPatch = Record<string, string>

export const LOGIN_SHELL_ENV_NAMES = [
  'PATH',
  'DBUS_SESSION_BUS_ADDRESS',
  'DISPLAY',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'SSH_AUTH_SOCK',
  'HOMEBREW_PREFIX',
  'HOMEBREW_CELLAR',
  'HOMEBREW_REPOSITORY',
  'XDG_CONFIG_HOME',
  'XDG_CURRENT_DESKTOP',
  'XDG_DATA_HOME',
  'XDG_RUNTIME_DIR',
  'XDG_SESSION_DESKTOP',
  'XDG_SESSION_TYPE',
  'WAYLAND_DISPLAY',
  '__MISE_DIFF'
] as const

const LOCALE_ENV_NAMES = ['LANG', 'LC_ALL', 'LC_CTYPE'] as const
const FALLBACK_LC_CTYPE = 'en_US.UTF-8'
// Interactive login shells with heavy rc files can take 8-13s to print the
// environment (measured on a dev machine), so wait longer than upstream's 5s.
// Only the agent probes wait for this; window creation never does.
export const LOGIN_SHELL_TIMEOUT_MS = 15_000
export const LAUNCHCTL_TIMEOUT_MS = 2_000
const PROCESS_TERMINATE_GRACE_MS = 1_000
const MAX_OUTPUT_BYTES = 1024 * 1024

function trimNonEmpty(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed && trimmed.length > 0 ? trimmed : undefined
}

function readEnvPath(env: NodeJS.ProcessEnv): string | undefined {
  return trimNonEmpty(env.PATH ?? env.Path ?? env.path)
}

function readUserLoginShell(): string | undefined {
  try {
    return trimNonEmpty(NodeOS.userInfo().shell)
  } catch {
    return undefined
  }
}

/** `$SHELL`, then the account's login shell, then the platform fallback, deduped. */
export function listLoginShellCandidates(
  platform: NodeJS.Platform,
  shell: string | undefined,
  userShell: string | null | undefined = readUserLoginShell()
): ReadonlyArray<string> {
  const fallbackShell =
    platform === 'darwin' ? '/bin/zsh' : platform === 'linux' ? '/bin/bash' : undefined
  const seen = new Set<string>()
  const candidates: string[] = []

  for (const candidate of [trimNonEmpty(shell), trimNonEmpty(userShell), fallbackShell]) {
    if (!candidate || seen.has(candidate)) {
      continue
    }
    seen.add(candidate)
    candidates.push(candidate)
  }

  return candidates
}

/**
 * Directories where agent CLIs are commonly installed but which `launchctl`'s
 * PATH lacks. Appended (lowest priority) only when the login shell gave no PATH.
 */
export function knownUserBinDirectories(
  platform: NodeJS.Platform,
  home: string | undefined
): string[] {
  const homeBin = home ? [`${home}/.local/bin`] : []
  // /opt/local/bin is MacPorts (where gh lives on the dev machine).
  if (platform === 'darwin') {
    return [...homeBin, '/opt/homebrew/bin', '/usr/local/bin', '/opt/local/bin']
  }
  if (platform === 'linux') return homeBin
  return []
}

/** Merges PATH values in order, dropping empty and repeated entries. */
export function mergePathEntries(
  preferredPath: string | undefined,
  inheritedPath: string | undefined,
  platform: NodeJS.Platform
): string | undefined {
  const delimiter = platform === 'win32' ? ';' : ':'
  const merged: string[] = []
  const seen = new Set<string>()

  for (const pathValue of [preferredPath, inheritedPath]) {
    if (!pathValue) continue
    for (const entry of pathValue.split(delimiter)) {
      const trimmedEntry = entry.trim()
      if (!trimmedEntry || seen.has(trimmedEntry)) {
        continue
      }
      seen.add(trimmedEntry)
      merged.push(trimmedEntry)
    }
  }

  return merged.length > 0 ? merged.join(delimiter) : undefined
}

const startMarker = (name: string): string => `__DBROWSER_ENV_${name}_START__`
const endMarker = (name: string): string => `__DBROWSER_ENV_${name}_END__`

export function capturePosixEnvironmentCommand(names: ReadonlyArray<string>): string {
  return names
    .map((name) =>
      [
        `printf '%s\\n' '${startMarker(name)}'`,
        `printenv ${name} || true`,
        `printf '%s\\n' '${endMarker(name)}'`
      ].join('; ')
    )
    .join('; ')
}

/** Reads the values printed between each variable's markers; empty values are omitted. */
export function extractEnvironment(output: string, names: ReadonlyArray<string>): EnvironmentPatch {
  const environment: EnvironmentPatch = {}

  for (const name of names) {
    const start = output.indexOf(startMarker(name))
    if (start === -1) continue

    const valueStart = start + startMarker(name).length
    const end = output.indexOf(endMarker(name), valueStart)
    if (end === -1) continue

    const value = output
      .slice(valueStart, end)
      .replace(/^\r?\n/, '')
      .replace(/\r?\n$/, '')
    if (value.length > 0) {
      environment[name] = value
    }
  }

  return environment
}

function executableName(command: string): string {
  return command.split(/[\\/]/u).at(-1) ?? command
}

/**
 * Default runner: spawns without a shell, ignores stdin, and kills the process
 * on timeout (SIGTERM, then SIGKILL after a grace period). Failures are logged
 * with the probe kind and executable name only, never the arguments.
 */
export const runShellCommand: RunShellCommand = (input) =>
  new Promise((resolve) => {
    let stdout = ''
    let settled = false
    const finish = (result: ShellCommandResult, reason?: string): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (reason) {
        console.warn(
          `Shell environment ${input.probe} probe (${executableName(input.command)}) ${reason}.`
        )
      }
      resolve(result)
    }

    let child: ReturnType<typeof spawn>
    try {
      child = spawn(input.command, [...input.args], {
        shell: false,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true
      })
    } catch {
      resolve({ stdout: '', exitCode: null })
      return
    }

    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      }, PROCESS_TERMINATE_GRACE_MS).unref()
      finish({ stdout: '', exitCode: null }, `timed out after ${input.timeoutMs}ms`)
    }, input.timeoutMs)

    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      if (stdout.length < MAX_OUTPUT_BYTES) stdout += chunk
    })
    child.on('error', () => finish({ stdout: '', exitCode: null }, 'failed to start'))
    child.on('close', (code) => {
      finish({ stdout, exitCode: code }, code === 0 ? undefined : `exited with code ${code}`)
    })
  })

async function runCommandOutput(
  runCommand: RunShellCommand,
  input: ShellCommandInput
): Promise<string> {
  const result = await runCommand(input)
  return result.exitCode === 0 ? result.stdout : ''
}

async function readLoginShellEnvironment(
  runCommand: RunShellCommand,
  shell: string,
  names: ReadonlyArray<string>
): Promise<EnvironmentPatch> {
  if (names.length === 0) return {}
  const output = await runCommandOutput(runCommand, {
    probe: 'login-shell',
    command: shell,
    args: ['-ilc', capturePosixEnvironmentCommand(names)],
    timeoutMs: LOGIN_SHELL_TIMEOUT_MS
  })
  return extractEnvironment(output, names)
}

async function readLaunchctlPath(runCommand: RunShellCommand): Promise<string | undefined> {
  const output = await runCommandOutput(runCommand, {
    probe: 'launchctl-path',
    command: '/bin/launchctl',
    args: ['getenv', 'PATH'],
    timeoutMs: LAUNCHCTL_TIMEOUT_MS
  })
  return trimNonEmpty(output)
}

export interface ShellEnvironmentConfig {
  /** Mutated in place (normally `process.env`). */
  readonly env: NodeJS.ProcessEnv
  readonly platform: NodeJS.Platform
  /** Account login shell; `undefined` reads it from the OS, `null` means none. */
  readonly userShell?: string | null
  readonly runCommand?: RunShellCommand
}

async function installPosixEnvironment(
  config: ShellEnvironmentConfig,
  runCommand: RunShellCommand
): Promise<void> {
  const { env, platform } = config
  const shellEnvironment: EnvironmentPatch = {}

  for (const shell of listLoginShellCandidates(platform, env.SHELL, config.userShell)) {
    Object.assign(
      shellEnvironment,
      await readLoginShellEnvironment(runCommand, shell, LOGIN_SHELL_ENV_NAMES)
    )
    if (shellEnvironment.PATH) break
  }

  const launchctlPath =
    platform === 'darwin' && !shellEnvironment.PATH
      ? await readLaunchctlPath(runCommand)
      : undefined
  const shellPath = trimNonEmpty(shellEnvironment.PATH)
  const mergedPath = mergePathEntries(
    mergePathEntries(shellPath ?? launchctlPath, readEnvPath(env), platform),
    shellPath ? undefined : knownUserBinDirectories(platform, env.HOME).join(':'),
    platform
  )

  if (mergedPath) {
    env.PATH = mergedPath
  }
  if (!env.SSH_AUTH_SOCK && shellEnvironment.SSH_AUTH_SOCK) {
    env.SSH_AUTH_SOCK = shellEnvironment.SSH_AUTH_SOCK
  }

  const shellPreferredEnvNames = [
    'DBUS_SESSION_BUS_ADDRESS',
    'XDG_CURRENT_DESKTOP',
    'XDG_SESSION_DESKTOP',
    'XDG_SESSION_TYPE',
    // mise's record of the PATH entries it added. It must travel with the
    // shell's PATH, or `mise x` can rebuild PATH behind a same-named wrapper
    // (`exec mise x claude -- claude`) that then re-runs itself forever.
    '__MISE_DIFF'
  ] as const
  for (const name of shellPreferredEnvNames) {
    if (shellEnvironment[name]) {
      env[name] = shellEnvironment[name]
    }
  }

  for (const name of [
    'DISPLAY',
    'HOMEBREW_PREFIX',
    'HOMEBREW_CELLAR',
    'HOMEBREW_REPOSITORY',
    'XDG_CONFIG_HOME',
    'XDG_DATA_HOME',
    'XDG_RUNTIME_DIR',
    'WAYLAND_DISPLAY'
  ] as const) {
    if (!env[name] && shellEnvironment[name]) {
      env[name] = shellEnvironment[name]
    }
  }

  // Locale variables form one precedence group: LC_ALL can override an inherited
  // LANG or LC_CTYPE, so only hydrate the group when the process has none of them.
  if (platform === 'darwin' && LOCALE_ENV_NAMES.every((name) => !trimNonEmpty(env[name]))) {
    for (const name of LOCALE_ENV_NAMES) {
      const value = trimNonEmpty(shellEnvironment[name])
      if (value) {
        env[name] = value
      }
    }

    // GUI launches inherit no locale from launchd, so spawned agents land in the C
    // locale. Set only LC_CTYPE to a UTF-8 locale available on older macOS
    // releases; leaving LANG unset keeps C-stable collation and formatting.
    if (LOCALE_ENV_NAMES.every((name) => !trimNonEmpty(env[name]))) {
      env.LC_CTYPE = FALLBACK_LC_CTYPE
    }
  }
}

/**
 * Hydrates `config.env` from the user's login shell. Never rejects: probe
 * failures leave the inherited environment in place. A no-op on Windows and
 * other non-POSIX platforms.
 */
export async function installShellEnvironment(config: ShellEnvironmentConfig): Promise<void> {
  if (config.platform !== 'darwin' && config.platform !== 'linux') return
  await installPosixEnvironment(config, config.runCommand ?? runShellCommand)
}
