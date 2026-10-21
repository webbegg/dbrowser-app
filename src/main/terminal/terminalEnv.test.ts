import { describe, expect, it } from 'vitest'

import {
  DBROWSER_MCP_TOKEN_ENV,
  buildTerminalEnv,
  commandShellArgs,
  dbrowserAgentEnv,
  resolveTerminalShell
} from './terminalEnv'

describe('buildTerminalEnv', () => {
  it('keeps the user environment and drops undefined values', () => {
    const env = buildTerminalEnv({ PATH: '/usr/bin', HOME: '/Users/me', EMPTY: undefined }, {})

    expect(env).toMatchObject({ PATH: '/usr/bin', HOME: '/Users/me' })
    expect(env).not.toHaveProperty('EMPTY')
  })

  it('strips variables leaked by Electron, Vite and the app itself', () => {
    const env = buildTerminalEnv(
      {
        PATH: '/usr/bin',
        ELECTRON_RENDERER_URL: 'http://localhost:5173',
        ELECTRON_RUN_AS_NODE: '1',
        ELECTRON_ENTRY: 'out/main/index.js',
        VITE_API: 'x',
        vite_lower: 'x',
        MAIN_VITE_KEY: 'x',
        RENDERER_VITE_KEY: 'x',
        PORT: '5173',
        NODE_OPTIONS: '--inspect',
        NODE_ENV: 'development',
        DBROWSER_LIVE_PROBES: '1'
      },
      {}
    )

    expect(Object.keys(env).sort()).toEqual(['BROWSER', 'COLORTERM', 'PATH', 'TERM'])
  })

  it('sets the terminal capabilities and keeps dev servers from opening a browser', () => {
    const env = buildTerminalEnv({ TERM: 'dumb', COLORTERM: '', BROWSER: 'firefox' }, {})

    expect(env).toMatchObject({
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      BROWSER: 'none'
    })
  })

  it('applies the extra environment last, over the base and the terminal defaults', () => {
    const env = buildTerminalEnv(
      { PATH: '/usr/bin', API_URL: 'from-shell' },
      { API_URL: 'from-project', BROWSER: 'chrome', PORT: '3000' }
    )

    expect(env).toMatchObject({
      PATH: '/usr/bin',
      API_URL: 'from-project',
      BROWSER: 'chrome',
      PORT: '3000'
    })
  })

  it('matches keys case-insensitively on Windows', () => {
    const env = buildTerminalEnv(
      { Path: 'C:\\Windows', node_env: 'x' },
      { PATH: 'C:\\bin' },
      'win32'
    )

    expect(env).toMatchObject({ Path: 'C:\\bin' })
    expect(env).not.toHaveProperty('PATH')
    expect(env).not.toHaveProperty('node_env')
  })
})

describe('resolveTerminalShell', () => {
  const exists =
    (...paths: string[]) =>
    (path: string): boolean =>
      paths.includes(path)

  it('uses $SHELL when it exists', () => {
    expect(
      resolveTerminalShell({
        env: { SHELL: '/opt/homebrew/bin/fish' },
        platform: 'darwin',
        fileExists: exists('/opt/homebrew/bin/fish', '/bin/zsh')
      })
    ).toEqual({ file: '/opt/homebrew/bin/fish', args: [] })
  })

  it('passes -o nopromptsp to zsh, as t3code does', () => {
    expect(
      resolveTerminalShell({
        env: { SHELL: '/bin/zsh' },
        platform: 'darwin',
        fileExists: exists('/bin/zsh')
      })
    ).toEqual({ file: '/bin/zsh', args: ['-o', 'nopromptsp'] })
  })

  it('falls back to zsh, bash, then sh when $SHELL is missing or unusable', () => {
    expect(
      resolveTerminalShell({
        env: { SHELL: '/nix/missing/zsh' },
        platform: 'linux',
        fileExists: exists('/bin/bash', '/bin/sh')
      })
    ).toEqual({ file: '/bin/bash', args: [] })
    expect(
      resolveTerminalShell({
        env: { SHELL: 'zsh' },
        platform: 'linux',
        fileExists: exists('/bin/sh')
      })
    ).toEqual({ file: '/bin/sh', args: [] })
  })

  it('still returns /bin/sh when no candidate can be found', () => {
    expect(resolveTerminalShell({ env: {}, platform: 'linux', fileExists: () => false })).toEqual({
      file: '/bin/sh',
      args: []
    })
  })

  it('uses COMSPEC, then PowerShell, on Windows', () => {
    expect(
      resolveTerminalShell({
        env: { COMSPEC: 'C:\\Windows\\System32\\cmd.exe' },
        platform: 'win32',
        fileExists: () => false
      })
    ).toEqual({ file: 'C:\\Windows\\System32\\cmd.exe', args: [] })
    expect(resolveTerminalShell({ env: {}, platform: 'win32', fileExists: () => false })).toEqual({
      file: 'powershell.exe',
      args: ['-NoLogo']
    })
  })
})

describe('commandShellArgs', () => {
  it('runs the command through a login shell on POSIX', () => {
    expect(commandShellArgs('/bin/zsh', 'pnpm run dev', 'darwin')).toEqual(['-lc', 'pnpm run dev'])
    expect(commandShellArgs('/bin/bash', 'npm install', 'linux')).toEqual(['-lc', 'npm install'])
  })

  it('uses the Windows shells own flags', () => {
    expect(commandShellArgs('C:\\Windows\\System32\\cmd.exe', 'npm run dev', 'win32')).toEqual([
      '/d',
      '/s',
      '/c',
      'npm run dev'
    ])
    expect(commandShellArgs('pwsh.exe', 'npm run dev', 'win32')).toEqual([
      '-NoLogo',
      '-NoProfile',
      '-Command',
      'npm run dev'
    ])
  })
})

describe('dbrowserAgentEnv', () => {
  it("gives the MCP URL, the token and the terminal's project while the server runs", () => {
    expect(
      dbrowserAgentEnv({ url: 'http://127.0.0.1:47123/mcp', token: 'secret' }, 'project-1')
    ).toEqual({
      DBROWSER_MCP_URL: 'http://127.0.0.1:47123/mcp',
      [DBROWSER_MCP_TOKEN_ENV]: 'secret',
      DBROWSER_PROJECT_ID: 'project-1'
    })
    expect(DBROWSER_MCP_TOKEN_ENV).toBe('DBROWSER_MCP_TOKEN')
  })

  it('gives nothing while the server is not running', () => {
    expect(dbrowserAgentEnv(null, 'project-1')).toEqual({})
  })
})
