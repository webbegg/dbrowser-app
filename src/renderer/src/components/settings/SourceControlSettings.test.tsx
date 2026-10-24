// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { GitHubAuthStatus } from '@shared/contracts'
import { SourceControlSettings } from './SourceControlSettings'

let root: Root
let container: HTMLDivElement

const STATUS: GitHubAuthStatus = { source: 'none', canStoreToken: true }

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('desktopBridge', { getGitHubAuthStatus: vi.fn(async () => STATUS) })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe('SourceControlSettings', () => {
  it('asks for a fine-grained token that can read and write pull requests', async () => {
    await act(async () => root.render(<SourceControlSettings />))
    const text = container.textContent ?? ''
    expect(text).toContain(
      'Create a fine-grained token with “Pull requests: Read and write” access to your repositories, so you can review and comment on pull requests here.'
    )
    expect(text).not.toContain('read-only Pull requests access')
    // The rest of the copy stays as it was.
    expect(text).toContain('If the GitHub CLI is installed, running gh auth login also works.')
    expect(container.querySelector('a')?.textContent).toBe('fine-grained token')
  })
})
