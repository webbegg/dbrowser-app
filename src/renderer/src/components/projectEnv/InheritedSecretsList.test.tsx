// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { InheritedSecretsList } from './InheritedSecretsList'

let root: Root
let container: HTMLDivElement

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

function rows(): Array<{ key: string; text: string }> {
  return [...container.querySelectorAll('li')].map((row) => ({
    key: row.querySelector('[data-inherited-key]')?.textContent ?? '',
    text: row.textContent ?? ''
  }))
}

describe('InheritedSecretsList', () => {
  it('lists the inherited keys read-only, marking the ones the project overrides', async () => {
    const openSettings = vi.fn()
    await act(async () =>
      root.render(
        <InheritedSecretsList
          keys={[
            { key: 'NPM_TOKEN', overridden: false },
            { key: 'GITHUB_TOKEN', overridden: true }
          ]}
          onOpenSettings={openSettings}
        />
      )
    )

    expect(rows().map((row) => row.key)).toEqual(['NPM_TOKEN', 'GITHUB_TOKEN'])
    expect(rows()[0].text).not.toContain('Overridden')
    expect(rows()[1].text).toContain('Overridden')
    // Read-only: no input, and the only button is the link to Settings.
    expect(container.querySelector('input, textarea')).toBeNull()
    const buttons = [...container.querySelectorAll('button')]
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(['Edit in Settings'])

    await act(async () => buttons[0].click())
    expect(openSettings).toHaveBeenCalledTimes(1)
  })

  it('renders nothing when the project inherits no global secret', async () => {
    await act(async () =>
      root.render(<InheritedSecretsList keys={[]} onOpenSettings={() => undefined} />)
    )

    expect(container.innerHTML).toBe('')
  })
})
