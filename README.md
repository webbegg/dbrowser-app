<div align="center">

# dbrowser

**A dev browser that sits beside your editor and your coding agent, for Vite projects.**

Open a Vite project and dbrowser runs its dev server, shows the page in an embedded browser, and
keeps the tools you reach for around it: console, network log, terminals, local git changes, env
files and pull request review. Your agent drives the same page through an MCP server, so it can
click, read the console and take screenshots of exactly what you see.

[![ci](https://github.com/webbegg/dbrowser-app/actions/workflows/ci.yml/badge.svg)](https://github.com/webbegg/dbrowser-app/actions/workflows/ci.yml)
![Electron 44](https://img.shields.io/badge/electron-44-47848F)
![React 19](https://img.shields.io/badge/react-19-61DAFB)
![TypeScript](https://img.shields.io/badge/typescript-5-3178C6)
![status: pre-release](https://img.shields.io/badge/status-pre--release-yellow)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

<img alt="dbrowser with a demo Vite project open: the project rail on the left, the page in the embedded browser in the middle, and the right panel open beside it" src="docs/screenshots/hero.png" width="800">

</div>

> [!NOTE]
> dbrowser is a personal project and has no packaged releases yet. You run it from source with
> `pnpm dev`, or build an installer yourself (see [Quick start](#quick-start)). I develop and use
> it on macOS; CI runs the checks on Ubuntu. Windows and Linux packaging is configured but not
> tested by me.

## Why use dbrowser

- **The browser is part of the workspace.** Each project has its own embedded browser (an
  Electron `<webview>` on a per-project session, so cookies and storage never mix between
  projects) next to a terminal drawer, a console, a network log and the project's files.
- **It runs your dev server for you.** dbrowser detects a Vite project from its `package.json`,
  picks the package manager from the lockfile, installs if `node_modules` is missing and runs the
  `dev`, `serve` or `start` script. It only does so after you trust the folder, and only those
  fixed script names. It also lists loopback servers you started yourself, so you can open them.
- **Your agent sees the same page.** dbrowser serves an MCP server on loopback. Its tools
  (`preview_navigate`, `preview_click`, `preview_screenshot`, `preview_console` and more) act on
  the project you have open, and a titlebar indicator shows when an agent is driving.
- **Pick an element, hand it to the agent.** The element picker copies a description of what you
  clicked (selector, role, text, component names when available), and `preview_picked_element`
  returns the latest pick to the agent.
- **Review pull requests without leaving.** A GitHub pull request list, a code view with
  highlighted diffs, review threads and a viewed tick per file, pending review comments, checks
  and a squash merge button.
- **Local first.** Everything runs on your machine. GitHub is the only network service the app
  talks to for itself, and only for the pull request features.

## A tour

| | |
| --- | --- |
| <img alt="The Network tab listing the demo page's requests with method, status, type and duration" src="docs/screenshots/network.png"> **Network**: every request the page makes, read from the project's session without attaching a debugger, so it works while DevTools are open | <img alt="The Changes tab showing a diff of local uncommitted changes in the demo project" src="docs/screenshots/changes.png"> **Changes**: the project's uncommitted files and their diffs, live as you or your agent edit |
| <img alt="Settings, Agent tools: the MCP server status and the Claude Code and Codex registration buttons" src="docs/screenshots/agent-tools.png"> **Agent tools**: the MCP server's status and one-click registration with Claude Code and Codex | |

The images show a fictional project, "Orbit Notes", served by Vite from a temporary folder.

## Quick start

You need Node 24 and pnpm 12 (the version is pinned in `packageManager`; Corepack or
`pnpm/action-setup` pick it up).

```bash
git clone https://github.com/webbegg/dbrowser-app
cd dbrowser-app
pnpm install
pnpm dev          # electron-vite dev, with HMR for the renderer
```

`pnpm install` downloads the Electron binary and installs `node-pty`: it ships prebuilt binaries
for macOS and Windows and compiles on Linux, so Linux needs Python, `make` and a C++ compiler.
The `.npmrc` points the Electron download at a mirror; delete those two `*_mirror` lines to use
the default host.

To add a project, open the command palette (⌘K / Ctrl+K) and choose Add project: pick a folder,
browse to one, clone a Git URL or start a new project. Then press Run in the dev server bar.

Build an installer (needs the matching OS for the platform target):

```bash
pnpm build:mac      # dmg
pnpm build:win      # nsis installer
pnpm build:linux    # AppImage, snap, deb
pnpm build:unpack   # an unpacked app in dist/, for a quick look
```

`pnpm build` alone typechecks, bundles main, preload and renderer into `out/`, and runs
`check:guest-preload`. `pnpm start` previews that build in Electron.

## How it works

### Three processes, one contract

```text
main      Electron main process: owns every service and every side effect
preload   the bridge: exposes a typed API to the window, plus a sandboxed guest preload
renderer  the window's UI: React 19, TanStack Router, Zustand, Tailwind CSS 4, Base UI
shared    the contract both sides import: zod schemas, IPC channels, keybindings, fuzzy search
```

The renderer never touches the file system, a process or a token. It calls typed IPC channels
defined in `src/shared/contracts`, and main answers only windows that are dbrowser's own (the
main frame, on the app's URL). Main keeps the project list, settings, dev servers, terminals,
git and GitHub access, and the secrets (encrypted with Electron's `safeStorage`).

### The embedded browser

Each project's page lives in a `<webview>` guest on its own partition. Main gates every attach
(only the current projects' partitions are allowed), hardens the guest, and gives it a sandboxed
preload (`src/preload/guest.ts`) for the element picker. From there main reads, per project:

- the console, from the guest's `console-message` events;
- the network log, from the partition's `session.webRequest` (observe only, no bodies or
  waterfall);
- screenshots, through `capturePage`.

### Automation: MCP over CDP

```text
coding agent ── MCP (streamable HTTP, bearer token, 127.0.0.1) ──> dbrowser main
                                                                      │
                                       Playwright connectOverCDP ─────┘
                                                                      ▼
                          loopback CDP relay ──> the project's guest webContents.debugger
```

- The MCP server answers `POST /mcp` on `127.0.0.1` behind a bearer token. Every request is
  checked for a loopback peer, `Host` and `Origin` (against DNS rebinding) and the token.
- The tools drive the **active workspace's** page: `preview_status`, `preview_navigate`,
  `preview_snapshot`, `preview_click`, `preview_type`, `preview_press`, `preview_hover`,
  `preview_select`, `preview_scroll`, `preview_evaluate`, `preview_wait_for`,
  `preview_screenshot`, `preview_console`, `preview_console_clear` and `preview_picked_element`.
- Under the automation tools, Playwright connects over CDP to a loopback WebSocket relay that
  exposes one project's guest as a minimal CDP browser. Its URL carries a random token, rotates
  when the lease ends, and never reaches the renderer. The debugger attaches for the first client
  and detaches after the last; it refuses while DevTools are open.
- Settings → Agent tools shows the server and registers it with Claude Code and Codex (main runs
  their CLIs). Terminals inside dbrowser also get the connection details as environment
  variables, so an agent started there finds the server.

### The workspace

A project rail on the left, an optional agent panel (a shell in the project's folder that starts
`claude`), the browser, and a right panel with Changes, All files, Checks and Review tabs and a
bottom drawer of Terminal, Console and Network. The panels resize by dragging their edges, and
they share the window width while the browser keeps a minimum.

## Project layout

| Path | What it is |
| --- | --- |
| [`src/main`](src/main) | The main process, one folder per service: `automation` (CDP relay, debugger leases), `mcp` (server and tools), `preview` (guests, console, network, picks), `devServer`, `terminal` and `pty` (node-pty in a utility process), `projects`, `projectEnv`, `localChanges`, `sourceControl` (GitHub), `providers`, `workspace`. |
| [`src/preload`](src/preload) | The window's bridge (`index.ts`) and the guest preload with the element picker (`guest.ts`). |
| [`src/renderer`](src/renderer) | The React app: routes, Zustand stores, and components for the browser, right panel, pull requests, settings and onboarding. |
| [`src/shared`](src/shared) | Contracts and pure helpers used by both sides. |
| [`scripts/smoke`](scripts/smoke) | Smoke scripts that run in a real Electron, plus the built-preload check. |
| [`LICENSES`](LICENSES) | Notices for the third-party code the app bundles or adapts. |

## Testing

```bash
pnpm lint
pnpm typecheck
pnpm test                 # vitest: unit and component tests, about 270 files
pnpm build                # typecheck, bundle, and check the built guest preload
```

Tests sit next to the code (`*.test.ts`, `*.test.tsx`). The renderer's component tests run in
jsdom; the main process tests use injected file systems and processes, and some run real `git`
in temporary folders. One test starts the real `node-pty`.

The smoke scripts bundle a main entry and run it in Electron with a hidden window, so they need
a display and the Electron binary:

```bash
pnpm smoke:cdp            # the CDP relay against a real guest
pnpm smoke:mcp            # the MCP server and its tools
pnpm smoke:automation     # Playwright driving a guest
pnpm smoke:capture        # screenshots and console capture
pnpm smoke:pick           # the element picker
pnpm smoke:registration   # registering the server with agent CLIs
```

CI runs lint, typecheck, the unit tests and the build on Ubuntu with Node 24. It skips the
Electron download, so it does not run the smoke scripts.

## Status

- **Pre-release.** The app works end to end for my own use. There are no packaged releases and
  the app does not check for updates (`electron-builder.yml` and `dev-app-update.yml` still hold
  a placeholder update URL).
- **Vite projects first.** Dev server detection looks for a `dev`, `serve` or `start` script and
  the usual lockfiles. Other pages open fine in the browser, but nothing is detected for them.
- **GitHub only** for pull requests, through a token from Settings, `GH_TOKEN` or
  `GITHUB_TOKEN`, or `gh auth token`.
- **Agents.** The agent panel starts Claude Code; MCP registration supports Claude Code and
  Codex.

## Acknowledgements

dbrowser began from, and still adapts parts of, [t3code](https://github.com/pingdotgg/t3code)
by T3 Tools (MIT): the browser host, several UI primitives and the CDP relay. Files adapted from
it carry a header, and the notice is in [`LICENSES/t3code-MIT.txt`](LICENSES/t3code-MIT.txt). Diffs
render with [`@pierre/diffs`](https://www.npmjs.com/package/@pierre/diffs) (Apache-2.0, see
[`LICENSES`](LICENSES)). The UI is built on [Base UI](https://base-ui.com),
[TanStack Router](https://tanstack.com/router), [Zustand](https://zustand.docs.pmnd.rs),
[xterm.js](https://xtermjs.org) and [Tailwind CSS](https://tailwindcss.com), automation on
[Playwright](https://playwright.dev) and the
[Model Context Protocol TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk).

## License

[MIT](LICENSE). Third-party notices are in [`LICENSES`](LICENSES).
