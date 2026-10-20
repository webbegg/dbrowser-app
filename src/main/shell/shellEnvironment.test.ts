// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Ported from upstream `apps/desktop/src/shell/DesktopShellEnvironment.test.ts`
 * (POSIX cases) and `packages/shared/src/shell.test.ts` (pure helpers). The
 * Effect child-process spawner is replaced by a fake `RunShellCommand`.
 */
import { describe, expect, it } from 'vitest'

import {
  capturePosixEnvironmentCommand,
  extractEnvironment,
  installShellEnvironment,
  LOGIN_SHELL_TIMEOUT_MS,
  listLoginShellCandidates,
  mergePathEntries,
  type RunShellCommand,
  type ShellCommandInput
} from './shellEnvironment'

function envOutput(values: Readonly<Record<string, string>>): string {
  return Object.entries(values)
    .flatMap(([name, value]) => [
      `__DBROWSER_ENV_${name}_START__`,
      value,
      `__DBROWSER_ENV_${name}_END__`
    ])
    .join('\n')
}

function fakeRunner(
  handler: (input: ShellCommandInput) => string | { output: string; exitCode: number }
): { run: RunShellCommand; calls: ShellCommandInput[] } {
  const calls: ShellCommandInput[] = []
  const run: RunShellCommand = async (input) => {
    calls.push(input)
    const result = handler(input)
    return typeof result === 'string'
      ? { stdout: result, exitCode: 0 }
      : { stdout: result.output, exitCode: result.exitCode }
  }
  return { run, calls }
}

describe('installShellEnvironment', () => {
  it('rejects PATH output from a failed shell and tries the next candidate', async () => {
    const env: NodeJS.ProcessEnv = { SHELL: '/bin/failing', PATH: '/usr/bin' }
    const { run, calls } = fakeRunner(({ command }) =>
      command === '/bin/failing'
        ? { output: envOutput({ PATH: '/failed/bin' }), exitCode: 7 }
        : envOutput({ PATH: '/home/test/.local/bin:/usr/bin' })
    )

    await installShellEnvironment({
      env,
      platform: 'linux',
      userShell: '/usr/local/bin/fish',
      runCommand: run
    })

    expect(calls.map((call) => call.command)).toEqual(['/bin/failing', '/usr/local/bin/fish'])
    expect(env.PATH).toBe('/home/test/.local/bin:/usr/bin')
  })

  it.each(['darwin', 'linux'] as const)(
    'uses the account shell when SHELL is missing on %s',
    async (platform) => {
      const env: NodeJS.ProcessEnv = { PATH: '/usr/bin' }
      const { run, calls } = fakeRunner(() => envOutput({ PATH: '/home/test/.local/bin:/usr/bin' }))

      await installShellEnvironment({
        env,
        platform,
        userShell: '/usr/local/bin/fish',
        runCommand: run
      })

      expect(calls.map((call) => call.command)).toEqual(['/usr/local/bin/fish'])
      expect(env.PATH).toBe('/home/test/.local/bin:/usr/bin')
    }
  )

  it('tries the account shell before the platform fallback when SHELL has no PATH', async () => {
    const env: NodeJS.ProcessEnv = { SHELL: '/bin/missing', PATH: '/usr/bin' }
    const { run, calls } = fakeRunner(({ command }) =>
      command === '/usr/local/bin/fish' ? envOutput({ PATH: '/home/test/.local/bin:/usr/bin' }) : ''
    )

    await installShellEnvironment({
      env,
      platform: 'linux',
      userShell: '/usr/local/bin/fish',
      runCommand: run
    })

    expect(calls.map((call) => call.command)).toEqual(['/bin/missing', '/usr/local/bin/fish'])
    expect(env.PATH).toBe('/home/test/.local/bin:/usr/bin')
  })

  it('hydrates PATH and missing SSH_AUTH_SOCK from the login shell on macOS', async () => {
    const env: NodeJS.ProcessEnv = {
      SHELL: '/bin/zsh',
      PATH: '/Users/test/.local/bin:/usr/bin'
    }
    const { run, calls } = fakeRunner(() =>
      envOutput({
        PATH: '/opt/homebrew/bin:/usr/bin',
        SSH_AUTH_SOCK: '/tmp/secretive.sock',
        HOMEBREW_PREFIX: '/opt/homebrew'
      })
    )

    await installShellEnvironment({ env, platform: 'darwin', userShell: null, runCommand: run })

    expect(calls).toHaveLength(1)
    expect(calls[0]?.command).toBe('/bin/zsh')
    expect(calls[0]?.args[0]).toBe('-ilc')
    expect(calls[0]?.timeoutMs).toBe(LOGIN_SHELL_TIMEOUT_MS)
    expect(env.PATH).toBe('/opt/homebrew/bin:/usr/bin:/Users/test/.local/bin')
    expect(env.SSH_AUTH_SOCK).toBe('/tmp/secretive.sock')
    expect(env.HOMEBREW_PREFIX).toBe('/opt/homebrew')
  })

  it('preserves inherited POSIX values when present', async () => {
    const env: NodeJS.ProcessEnv = {
      SHELL: '/bin/zsh',
      PATH: '/usr/bin',
      SSH_AUTH_SOCK: '/tmp/inherited.sock'
    }
    const { run } = fakeRunner(() =>
      envOutput({ PATH: '/opt/homebrew/bin:/usr/bin', SSH_AUTH_SOCK: '/tmp/login-shell.sock' })
    )

    await installShellEnvironment({ env, platform: 'darwin', userShell: null, runCommand: run })

    expect(env.PATH).toBe('/opt/homebrew/bin:/usr/bin')
    expect(env.SSH_AUTH_SOCK).toBe('/tmp/inherited.sock')
  })

  it('hydrates the locale from the login shell on macOS', async () => {
    const env: NodeJS.ProcessEnv = { SHELL: '/bin/zsh', PATH: '/usr/bin' }
    const { run } = fakeRunner(() =>
      envOutput({ PATH: '/opt/homebrew/bin:/usr/bin', LANG: 'de_DE.UTF-8' })
    )

    await installShellEnvironment({ env, platform: 'darwin', userShell: null, runCommand: run })

    expect(env.LANG).toBe('de_DE.UTF-8')
  })

  it('preserves an inherited locale over the login shell on macOS', async () => {
    const env: NodeJS.ProcessEnv = { SHELL: '/bin/zsh', PATH: '/usr/bin', LANG: 'en_US.UTF-8' }
    const { run } = fakeRunner(() =>
      envOutput({ PATH: '/opt/homebrew/bin:/usr/bin', LANG: 'de_DE.UTF-8' })
    )

    await installShellEnvironment({ env, platform: 'darwin', userShell: null, runCommand: run })

    expect(env.LANG).toBe('en_US.UTF-8')
  })

  it('does not mix login-shell locale categories into an inherited locale', async () => {
    const env: NodeJS.ProcessEnv = { SHELL: '/bin/zsh', PATH: '/usr/bin', LANG: 'en_US.UTF-8' }
    const { run } = fakeRunner(() =>
      envOutput({ PATH: '/opt/homebrew/bin:/usr/bin', LC_ALL: 'de_DE.UTF-8' })
    )

    await installShellEnvironment({ env, platform: 'darwin', userShell: null, runCommand: run })

    expect(env.LANG).toBe('en_US.UTF-8')
    expect(env.LC_ALL).toBeUndefined()
  })

  it('falls back to a UTF-8 LC_CTYPE when no locale is available on macOS', async () => {
    const env: NodeJS.ProcessEnv = { SHELL: '/bin/zsh', PATH: '/usr/bin' }
    const { run } = fakeRunner(() => envOutput({ PATH: '/opt/homebrew/bin:/usr/bin' }))

    await installShellEnvironment({ env, platform: 'darwin', userShell: null, runCommand: run })

    expect(env.LANG).toBeUndefined()
    expect(env.LC_ALL).toBeUndefined()
    expect(env.LC_CTYPE).toBe('en_US.UTF-8')
  })

  it('does not apply the locale fallback on linux', async () => {
    const env: NodeJS.ProcessEnv = { SHELL: '/bin/zsh', PATH: '/usr/bin' }
    const { run } = fakeRunner(() => envOutput({ PATH: '/home/linuxbrew/.linuxbrew/bin:/usr/bin' }))

    await installShellEnvironment({ env, platform: 'linux', userShell: null, runCommand: run })

    expect(env.LANG).toBeUndefined()
    expect(env.LC_CTYPE).toBeUndefined()
  })

  it('hydrates PATH and missing SSH_AUTH_SOCK from the login shell on linux', async () => {
    const env: NodeJS.ProcessEnv = { SHELL: '/bin/zsh', PATH: '/usr/bin' }
    const { run } = fakeRunner(() =>
      envOutput({
        PATH: '/home/linuxbrew/.linuxbrew/bin:/usr/bin',
        SSH_AUTH_SOCK: '/tmp/secretive.sock'
      })
    )

    await installShellEnvironment({ env, platform: 'linux', userShell: null, runCommand: run })

    expect(env.PATH).toBe('/home/linuxbrew/.linuxbrew/bin:/usr/bin')
    expect(env.SSH_AUTH_SOCK).toBe('/tmp/secretive.sock')
  })

  it("keeps mise's PATH record with the login shell PATH", async () => {
    const env: NodeJS.ProcessEnv = { SHELL: '/bin/bash', PATH: '/usr/bin' }
    const { run } = fakeRunner(() =>
      envOutput({
        PATH: '/home/me/.local/bin:/mise/installs/claude/latest:/mise/shims',
        __MISE_DIFF: 'mise-diff'
      })
    )

    await installShellEnvironment({ env, platform: 'linux', userShell: null, runCommand: run })

    expect(env.__MISE_DIFF).toBe('mise-diff')
  })

  it('falls back to launchctl PATH on macOS when shell probing does not return one', async () => {
    const env: NodeJS.ProcessEnv = { SHELL: '/opt/homebrew/bin/nu', PATH: '/usr/bin' }
    const { run, calls } = fakeRunner(({ command }) =>
      command === '/bin/launchctl' ? '/opt/homebrew/bin:/usr/bin' : ''
    )

    await installShellEnvironment({ env, platform: 'darwin', userShell: null, runCommand: run })

    expect(calls.map((call) => call.command)).toEqual([
      '/opt/homebrew/bin/nu',
      '/bin/zsh',
      '/bin/launchctl'
    ])
    expect(calls[2]?.args).toEqual(['getenv', 'PATH'])
    expect(calls[2]?.timeoutMs).toBe(2000)
    expect(env.PATH).toBe('/opt/homebrew/bin:/usr/bin:/usr/local/bin:/opt/local/bin')
  })

  it('keeps the inherited PATH when every probe fails', async () => {
    const env: NodeJS.ProcessEnv = { SHELL: '/bin/zsh', PATH: '/usr/bin:/bin' }
    const { run } = fakeRunner(() => ({ output: '', exitCode: 1 }))

    await installShellEnvironment({ env, platform: 'darwin', userShell: null, runCommand: run })

    expect(env.PATH).toBe('/usr/bin:/bin:/opt/homebrew/bin:/usr/local/bin:/opt/local/bin')
  })

  it('appends well-known user bin directories when the login shell gives no PATH', async () => {
    const env: NodeJS.ProcessEnv = { SHELL: '/bin/zsh', HOME: '/Users/test', PATH: '/usr/bin' }
    const { run } = fakeRunner(({ command }) =>
      command === '/bin/launchctl' ? '/usr/bin:/bin' : { output: '', exitCode: 1 }
    )

    await installShellEnvironment({ env, platform: 'darwin', userShell: null, runCommand: run })

    expect(env.PATH).toBe(
      '/usr/bin:/bin:/Users/test/.local/bin:/opt/homebrew/bin:/usr/local/bin:/opt/local/bin'
    )
  })

  it('does not append fallback directories when the login shell returns a PATH', async () => {
    const env: NodeJS.ProcessEnv = { SHELL: '/bin/zsh', HOME: '/Users/test', PATH: '/usr/bin' }
    const { run } = fakeRunner(() => envOutput({ PATH: '/custom/bin:/usr/bin' }))

    await installShellEnvironment({ env, platform: 'darwin', userShell: null, runCommand: run })

    expect(env.PATH).toBe('/custom/bin:/usr/bin')
  })

  it('gives slow interactive login shells enough time to print the environment', async () => {
    const env: NodeJS.ProcessEnv = { SHELL: '/bin/zsh', PATH: '/usr/bin' }
    const { run, calls } = fakeRunner(() => envOutput({ PATH: '/usr/bin' }))

    await installShellEnvironment({ env, platform: 'darwin', userShell: null, runCommand: run })

    expect(calls[0]?.timeoutMs).toBeGreaterThanOrEqual(15_000)
  })

  it('does nothing on Windows', async () => {
    const env: NodeJS.ProcessEnv = { PATH: 'C:\\Windows' }
    const { run, calls } = fakeRunner(() => envOutput({ PATH: 'C:\\Tools' }))

    await installShellEnvironment({ env, platform: 'win32', userShell: null, runCommand: run })

    expect(calls).toHaveLength(0)
    expect(env.PATH).toBe('C:\\Windows')
  })
})

describe('capturePosixEnvironmentCommand', () => {
  it('uses a shell-agnostic printenv probe between markers', () => {
    const command = capturePosixEnvironmentCommand(['PATH'])
    expect(command).toContain('printenv PATH || true')
    expect(command).toContain('__DBROWSER_ENV_PATH_START__')
    expect(command).toContain('__DBROWSER_ENV_PATH_END__')
  })
})

describe('extractEnvironment', () => {
  it('extracts multiple environment variables from noisy login shell output', () => {
    const output = [
      'Welcome to your shell!',
      '__DBROWSER_ENV_PATH_START__',
      '/a:/b',
      '__DBROWSER_ENV_PATH_END__',
      '__DBROWSER_ENV_SSH_AUTH_SOCK_START__',
      '/tmp/secretive.sock',
      '__DBROWSER_ENV_SSH_AUTH_SOCK_END__'
    ].join('\n')

    expect(extractEnvironment(output, ['PATH', 'SSH_AUTH_SOCK'])).toEqual({
      PATH: '/a:/b',
      SSH_AUTH_SOCK: '/tmp/secretive.sock'
    })
  })

  it('omits environment variables that are missing or empty', () => {
    const output = [
      '__DBROWSER_ENV_PATH_START__',
      '/a:/b',
      '__DBROWSER_ENV_PATH_END__',
      '__DBROWSER_ENV_SSH_AUTH_SOCK_START__',
      '__DBROWSER_ENV_SSH_AUTH_SOCK_END__'
    ].join('\n')

    expect(extractEnvironment(output, ['PATH', 'SSH_AUTH_SOCK', 'LANG'])).toEqual({
      PATH: '/a:/b'
    })
  })

  it('preserves surrounding whitespace in captured values', () => {
    const output = [
      '__DBROWSER_ENV_CUSTOM_VAR_START__',
      '  padded value  ',
      '__DBROWSER_ENV_CUSTOM_VAR_END__'
    ].join('\n')

    expect(extractEnvironment(output, ['CUSTOM_VAR'])).toEqual({ CUSTOM_VAR: '  padded value  ' })
  })

  it('ignores a start marker without its end marker', () => {
    expect(extractEnvironment('__DBROWSER_ENV_PATH_START__\n/a:/b', ['PATH'])).toEqual({})
  })
})

describe('listLoginShellCandidates', () => {
  it('returns env shell, user shell, then the platform fallback without duplicates', () => {
    expect(listLoginShellCandidates('darwin', ' /opt/homebrew/bin/nu ', '/bin/zsh')).toEqual([
      '/opt/homebrew/bin/nu',
      '/bin/zsh'
    ])
  })

  it('falls back to the platform default when no shells are available', () => {
    expect(listLoginShellCandidates('linux', undefined, '')).toEqual(['/bin/bash'])
  })
})

describe('mergePathEntries', () => {
  it('prefers login-shell PATH entries and keeps inherited extras', () => {
    expect(
      mergePathEntries('/opt/homebrew/bin:/usr/bin', '/Users/test/.local/bin:/usr/bin', 'darwin')
    ).toBe('/opt/homebrew/bin:/usr/bin:/Users/test/.local/bin')
  })

  it('uses the platform-specific delimiter', () => {
    expect(mergePathEntries('C:\\Tools;C:\\Windows', 'C:\\Windows;C:\\Git', 'win32')).toBe(
      'C:\\Tools;C:\\Windows;C:\\Git'
    )
  })

  it('returns undefined when there are no entries', () => {
    expect(mergePathEntries(undefined, ' : ', 'darwin')).toBeUndefined()
  })
})
