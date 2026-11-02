import { describe, expect, it } from 'vitest'

import { CommandTimeoutError, isCommandMissingError, runCommand } from './runCommand'

const node = process.execPath

describe('runCommand', () => {
  it('collects stdout, stderr and the exit code', async () => {
    const result = await runCommand(
      node,
      ['-e', 'process.stdout.write("out"); process.stderr.write("err"); process.exit(3)'],
      { timeoutMs: 5000 }
    )

    expect(result).toEqual({ code: 3, stdout: 'out', stderr: 'err' })
  })

  it('passes the environment to the child', async () => {
    const result = await runCommand(node, ['-e', 'process.stdout.write(process.env.PROBE_VALUE)'], {
      timeoutMs: 5000,
      env: { ...process.env, PROBE_VALUE: 'from-env' }
    })

    expect(result.stdout).toBe('from-env')
  })

  it('caps each stream at 256 KiB by default, and at maxOutputChars when given', async () => {
    const script = 'process.stdout.write("x".repeat(1024 * 1024))'
    const capped = await runCommand(node, ['-e', script], { timeoutMs: 5000 })
    const full = await runCommand(node, ['-e', script], {
      timeoutMs: 5000,
      maxOutputChars: 2 * 1024 * 1024
    })

    expect(capped.stdout.length).toBeGreaterThanOrEqual(256 * 1024)
    expect(capped.stdout.length).toBeLessThan(1024 * 1024)
    expect(full.stdout.length).toBe(1024 * 1024)
  })

  it('rejects with a command-missing error when the binary does not exist', async () => {
    const error = await runCommand('dbrowser-definitely-not-a-command', ['--version'], {
      timeoutMs: 5000
    }).catch((cause: unknown) => cause)

    expect(isCommandMissingError(error)).toBe(true)
  })

  it('rejects with a timeout error and kills a command that runs too long', async () => {
    const started = Date.now()
    const error = await runCommand(node, ['-e', 'setTimeout(() => {}, 10000)'], {
      timeoutMs: 200
    }).catch((cause: unknown) => cause)

    expect(error).toBeInstanceOf(CommandTimeoutError)
    expect(isCommandMissingError(error)).toBe(false)
    expect(Date.now() - started).toBeLessThan(5000)
  })
})

describe('isCommandMissingError', () => {
  it('recognizes only ENOENT errors', () => {
    expect(isCommandMissingError(Object.assign(new Error('x'), { code: 'ENOENT' }))).toBe(true)
    expect(isCommandMissingError(Object.assign(new Error('x'), { code: 'EACCES' }))).toBe(false)
    expect(isCommandMissingError('ENOENT')).toBe(false)
  })
})
