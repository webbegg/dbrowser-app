/**
 * Spawns `git clone` and streams its stderr line by line. Git redraws its
 * progress counters with a bare `\r`, so every `\r` and `\n` ends a line.
 * The binary is spawned directly (no shell) with an argument array; a spawn
 * `ENOENT` rejects `exit`, which the tracker reports as "Git is not
 * installed".
 */
import { spawn } from 'node:child_process'

export interface GitCloneRequest {
  readonly cwd: string
  readonly args: readonly string[]
  readonly env: NodeJS.ProcessEnv
  readonly onStderrLine: (line: string) => void
}

export interface GitCloneExit {
  /** `null` when git was ended by a signal. */
  readonly code: number | null
  readonly signal: NodeJS.Signals | null
}

export interface GitCloneRun {
  /** Resolves when git exits; rejects with the spawn error. */
  readonly exit: Promise<GitCloneExit>
  /** Ends git (SIGTERM, then SIGKILL after a grace period). */
  kill(): void
}

export type GitCloneRunner = (request: GitCloneRequest) => GitCloneRun

/** Longest partial line kept while waiting for its end. */
const MAX_PENDING_LINE_CHARS = 16 * 1024
const KILL_GRACE_MS = 2_000

export function createStderrLineSplitter(
  onLine: (line: string) => void,
  maxPendingChars = MAX_PENDING_LINE_CHARS
): { push(chunk: string): void; flush(): void } {
  let pending = ''
  return {
    push(chunk) {
      const parts = (pending + chunk).split(/\r\n|[\r\n]/)
      pending = parts.pop() ?? ''
      for (const part of parts) {
        if (part.length > 0) onLine(part)
      }
      if (pending.length > maxPendingChars) {
        onLine(pending)
        pending = ''
      }
    },
    flush() {
      if (pending.length > 0) onLine(pending)
      pending = ''
    }
  }
}

export const spawnGitClone: GitCloneRunner = (request) => {
  const child = spawn('git', [...request.args], {
    cwd: request.cwd,
    env: request.env,
    shell: false,
    stdio: ['ignore', 'ignore', 'pipe'],
    windowsHide: true
  })
  const splitter = createStderrLineSplitter(request.onStderrLine)
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (chunk: string) => splitter.push(chunk))

  const exit = new Promise<GitCloneExit>((resolve, reject) => {
    child.once('error', reject)
    child.once('close', (code, signal) => {
      splitter.flush()
      resolve({ code, signal })
    })
  })

  return {
    exit,
    kill() {
      if (child.exitCode !== null || child.signalCode !== null) return
      child.kill('SIGTERM')
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
      }, KILL_GRACE_MS).unref()
    }
  }
}
