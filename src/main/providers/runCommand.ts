/**
 * Runs a provider CLI with a timeout. Detection never calls `which`: the
 * binary is spawned directly (with the PATH repaired from the login shell),
 * and a spawn `ENOENT` means "not installed". Nothing here caches results,
 * so a CLI installed a moment ago is found on the next check.
 */
import { spawn } from 'node:child_process'

export interface RunCommandOptions {
  readonly timeoutMs: number
  readonly env?: NodeJS.ProcessEnv
  readonly cwd?: string
  /** Characters kept per stream; defaults to 256 KiB. Output past it is dropped. */
  readonly maxOutputChars?: number
}

export interface CommandOutput {
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
}

export type RunCommand = (
  command: string,
  args: readonly string[],
  options: RunCommandOptions
) => Promise<CommandOutput>

export class CommandTimeoutError extends Error {
  readonly timeoutMs: number

  constructor(command: string, timeoutMs: number) {
    super(`${command} timed out after ${timeoutMs}ms.`)
    this.name = 'CommandTimeoutError'
    this.timeoutMs = timeoutMs
  }
}

/** True for the spawn error a missing executable produces. */
export function isCommandMissingError(error: unknown): boolean {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT'
}

const KILL_GRACE_MS = 1_000
const MAX_OUTPUT_CHARS = 256 * 1024

/**
 * Resolves with the exit code and output (a non-zero exit is not an error);
 * rejects with the spawn error (`ENOENT` when the binary is missing) or a
 * `CommandTimeoutError` after killing the process.
 */
export const runCommand: RunCommand = (command, args, options) =>
  new Promise<CommandOutput>((resolve, reject) => {
    let stdout = ''
    let stderr = ''
    let settled = false
    const maxOutputChars = options.maxOutputChars ?? MAX_OUTPUT_CHARS

    const child = spawn(command, [...args], {
      env: options.env ?? process.env,
      ...(options.cwd ? { cwd: options.cwd } : {}),
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    })

    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      child.kill('SIGTERM')
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      }, KILL_GRACE_MS).unref()
      reject(new CommandTimeoutError(command, options.timeoutMs))
    }, options.timeoutMs)

    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      if (stdout.length < maxOutputChars) stdout += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      if (stderr.length < maxOutputChars) stderr += chunk
    })
    child.on('error', (error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(error)
    })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ code, stdout, stderr })
    })
  })
