// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { GlobalEnvSnapshot } from '@shared/contracts/projectEnv'
import { EnvironmentSettings } from './EnvironmentSettings'

let root: Root
let container: HTMLDivElement
let bridge: {
  getGlobalEnv: ReturnType<typeof vi.fn>
  setGlobalSecret: ReturnType<typeof vi.fn>
  deleteGlobalSecret: ReturnType<typeof vi.fn>
  revealGlobalSecret: ReturnType<typeof vi.fn>
}

const WITH_TOKEN: GlobalEnvSnapshot = { secrets: [{ key: 'NPM_TOKEN' }], secretsAvailable: true }

function stubBridge(initial: GlobalEnvSnapshot): void {
  bridge = {
    getGlobalEnv: vi.fn(async () => initial),
    setGlobalSecret: vi.fn(async ({ key }: { key: string }) => ({
      secrets: [...initial.secrets, { key }],
      secretsAvailable: true
    })),
    deleteGlobalSecret: vi.fn(async () => ({ secrets: [], secretsAvailable: true })),
    revealGlobalSecret: vi.fn(async () => 'dummy-npm-value')
  }
  vi.stubGlobal('desktopBridge', bridge)
}

function button(label: string): HTMLButtonElement {
  const found = [...document.querySelectorAll('button')].find(
    (candidate) =>
      candidate.getAttribute('aria-label') === label || candidate.textContent?.trim() === label
  )
  if (!found) throw new Error(`No button "${label}"`)
  return found
}

function type(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

async function click(element: HTMLElement): Promise<void> {
  await act(async () => element.click())
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe('EnvironmentSettings', () => {
  it('lists the global secret keys, masked, with copy for every project', async () => {
    stubBridge(WITH_TOKEN)
    await act(async () => root.render(<EnvironmentSettings />))

    const text = container.textContent ?? ''
    expect(bridge.getGlobalEnv).toHaveBeenCalled()
    expect(text).toContain('NPM_TOKEN')
    expect(text).toContain('••••••••')
    expect(text).not.toContain('dummy-npm-value')
    expect(text).toContain(
      "Encrypted with your system keychain and given to every project's dev server and new terminals. A project override or secret with the same name wins."
    )
    expect(text).not.toMatch(/this project/i)
  })

  it('adds a global secret and lists its key', async () => {
    stubBridge({ secrets: [], secretsAvailable: true })
    await act(async () => root.render(<EnvironmentSettings />))
    expect(container.textContent).toContain('No secrets.')

    await click(button('Add secret'))
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      "injected into every project's dev server and new terminals"
    )
    const [keyInput, valueInput] = [
      ...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input')
    ]
    await act(async () => {
      type(keyInput, 'OPENAI_API_KEY')
      type(valueInput, 'dummy-ai')
    })
    await click(document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!)

    expect(bridge.setGlobalSecret).toHaveBeenCalledWith({
      key: 'OPENAI_API_KEY',
      value: 'dummy-ai'
    })
    expect(container.textContent).toContain('OPENAI_API_KEY')
    expect(container.textContent).not.toContain('dummy-ai')
  })

  it('reveals a value on request and deletes a secret after confirming', async () => {
    stubBridge(WITH_TOKEN)
    await act(async () => root.render(<EnvironmentSettings />))

    await click(button('Reveal NPM_TOKEN'))
    expect(bridge.revealGlobalSecret).toHaveBeenCalledWith({ key: 'NPM_TOKEN' })
    expect(container.textContent).toContain('dummy-npm-value')

    await click(button('Delete NPM_TOKEN'))
    expect(document.body.textContent).toContain('in every project')
    await click(button('Delete'))
    expect(bridge.deleteGlobalSecret).toHaveBeenCalledWith({ key: 'NPM_TOKEN' })
    expect(container.textContent).not.toContain('NPM_TOKEN')
  })

  it('shows why the last action on a secret failed', async () => {
    stubBridge(WITH_TOKEN)
    bridge.deleteGlobalSecret.mockRejectedValue(
      new Error(
        "Error invoking remote method 'desktop:global-env-delete-secret': Error: Disk full."
      )
    )
    await act(async () => root.render(<EnvironmentSettings />))

    await click(button('Delete NPM_TOKEN'))
    await click(button('Delete'))
    expect(container.textContent).toContain('Disk full.')
    expect(container.textContent).not.toContain('Error invoking')
  })

  it('says global secrets cannot be saved without encryption', async () => {
    stubBridge({ secrets: [], secretsAvailable: false })
    await act(async () => root.render(<EnvironmentSettings />))

    expect(container.textContent).toContain(
      'This system offers no encryption for dbrowser to use, so global secrets cannot be saved or read.'
    )
    expect(container.textContent).not.toContain('Use overrides')
    expect(button('Add secret').disabled).toBe(true)
  })
})
