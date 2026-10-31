// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { EnvSecretsPanel, type SecretsPanelActions } from './EnvSecretsPanel'

let root: Root
let container: HTMLDivElement

function fakeActions(): SecretsPanelActions & {
  setSecret: ReturnType<typeof vi.fn>
  deleteSecret: ReturnType<typeof vi.fn>
  revealSecret: ReturnType<typeof vi.fn>
} {
  return {
    setSecret: vi.fn(async () => {}),
    deleteSecret: vi.fn(async () => {}),
    revealSecret: vi.fn(async (key: string) => `value-of-${key}`)
  }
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

describe('EnvSecretsPanel', () => {
  it('lists the keys it is given with their values masked', async () => {
    await act(async () =>
      root.render(
        <EnvSecretsPanel
          secrets={[{ key: 'API_TOKEN' }, { key: 'NPM_TOKEN' }]}
          available
          actions={fakeActions()}
        />
      )
    )
    const text = container.textContent ?? ''
    expect(text).toContain('API_TOKEN')
    expect(text).toContain('NPM_TOKEN')
    expect(text).toContain('••••••••')
    expect(text).not.toContain('This system offers no encryption')
    expect(button('Add secret').disabled).toBe(false)
  })

  it('says encryption is unavailable and disables every action', async () => {
    await act(async () =>
      root.render(
        <EnvSecretsPanel
          secrets={[{ key: 'API_TOKEN' }]}
          available={false}
          actions={fakeActions()}
        />
      )
    )
    expect(container.textContent).toContain(
      'This system offers no encryption for dbrowser to use, so secrets cannot be saved or read.'
    )
    expect(button('Add secret').disabled).toBe(true)
    expect(button('Reveal API_TOKEN').disabled).toBe(true)
    expect(button('Replace API_TOKEN').disabled).toBe(true)
    expect(button('Delete API_TOKEN').disabled).toBe(true)
  })

  it('reveals one row through the given action and hides it again', async () => {
    const actions = fakeActions()
    await act(async () =>
      root.render(
        <EnvSecretsPanel
          secrets={[{ key: 'API_TOKEN' }, { key: 'NPM_TOKEN' }]}
          available
          actions={actions}
        />
      )
    )
    await click(button('Reveal API_TOKEN'))
    expect(actions.revealSecret).toHaveBeenCalledWith('API_TOKEN')
    expect(container.textContent).toContain('value-of-API_TOKEN')
    expect(container.textContent).not.toContain('value-of-NPM_TOKEN')

    await click(button('Hide API_TOKEN'))
    expect(container.textContent).not.toContain('value-of-API_TOKEN')
  })

  it('adds a secret through the given action', async () => {
    const actions = fakeActions()
    await act(async () => root.render(<EnvSecretsPanel secrets={[]} available actions={actions} />))
    expect(container.textContent).toContain('No secrets.')
    await click(button('Add secret'))
    const [keyInput, valueInput] = [
      ...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input')
    ]
    await act(async () => {
      type(keyInput, 'API_TOKEN')
      type(valueInput, 's3cret')
    })
    const submit = document.querySelector<HTMLButtonElement>(
      '[role="dialog"] button[type="submit"]'
    )
    expect(submit?.textContent).toBe('Add secret')
    await click(submit!)
    expect(actions.setSecret).toHaveBeenCalledWith('API_TOKEN', 's3cret')
  })

  it('deletes a secret through the given action after confirming', async () => {
    const actions = fakeActions()
    await act(async () =>
      root.render(<EnvSecretsPanel secrets={[{ key: 'API_TOKEN' }]} available actions={actions} />)
    )
    await click(button('Delete API_TOKEN'))
    expect(actions.deleteSecret).not.toHaveBeenCalled()
    await click(button('Delete'))
    expect(actions.deleteSecret).toHaveBeenCalledWith('API_TOKEN')
  })

  it('shows each row its own pending and error state', async () => {
    await act(async () =>
      root.render(
        <EnvSecretsPanel
          secrets={[
            { key: 'API_TOKEN', pending: true },
            { key: 'NPM_TOKEN', error: 'Could not delete.' }
          ]}
          available
          actions={fakeActions()}
        />
      )
    )
    expect(button('Delete API_TOKEN').disabled).toBe(true)
    expect(button('Delete NPM_TOKEN').disabled).toBe(false)
    expect(container.textContent).toContain('Could not delete.')
  })
})
