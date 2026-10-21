// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DiscoveredLocalServer } from '@shared/contracts/localServers'
import { BrowserToolbar } from './BrowserToolbar'

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function server(port: number, processName: string | null): DiscoveredLocalServer {
  return { host: 'localhost', port, url: `http://localhost:${port}`, processName, pid: 1 }
}

const SERVERS = [server(3000, 'next-server'), server(8000, 'python3')]

function render(
  props: {
    suggestions?: readonly DiscoveredLocalServer[]
    onOpen?: (url: string) => void
    onEditingChange?: (editing: boolean) => void
    pick?: { pressed: boolean; disabled: boolean; onToggle: () => void }
  } = {}
): void {
  act(() =>
    root.render(
      <BrowserToolbar
        url="http://localhost:5173/"
        loading={false}
        canGoBack={false}
        canGoForward={false}
        canReload
        inputDisabled={false}
        onBack={vi.fn()}
        onForward={vi.fn()}
        onReload={vi.fn()}
        onOpen={props.onOpen ?? vi.fn()}
        onInvalidInput={vi.fn()}
        suggestions={props.suggestions}
        onEditingChange={props.onEditingChange}
        pick={props.pick}
        trailing={null}
      />
    )
  )
}

function input(): HTMLInputElement {
  const element = container.querySelector<HTMLInputElement>('input[aria-label="Address"]')
  if (!element) throw new Error('no URL bar')
  return element
}

function options(): HTMLElement[] {
  return [...document.body.querySelectorAll<HTMLElement>('[role="option"]')]
}

function type(value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  act(() => {
    setter?.call(input(), value)
    input().dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function press(key: string): void {
  act(() => {
    input().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  })
}

describe('BrowserToolbar suggestions', () => {
  it('offers the local servers while the URL bar is focused', () => {
    const onEditingChange = vi.fn()
    render({ suggestions: SERVERS, onEditingChange })
    expect(options()).toHaveLength(0)

    act(() => input().focus())
    expect(onEditingChange).toHaveBeenLastCalledWith(true)
    expect(input().getAttribute('aria-expanded')).toBe('true')
    expect(options().map((option) => option.textContent)).toEqual([
      'next-serverhttp://localhost:3000',
      'python3http://localhost:8000'
    ])

    act(() => input().blur())
    expect(onEditingChange).toHaveBeenLastCalledWith(false)
    expect(options()).toHaveLength(0)
  })

  it('filters the suggestions by what is typed', () => {
    render({ suggestions: SERVERS })
    act(() => input().focus())
    type('pyth')
    expect(options().map((option) => option.textContent)).toEqual(['python3http://localhost:8000'])
    type('example.com')
    expect(options()).toHaveLength(0)
    expect(input().getAttribute('aria-expanded')).toBe('false')
  })

  it('opens the highlighted suggestion with the arrow keys and Enter', () => {
    const onOpen = vi.fn()
    render({ suggestions: SERVERS, onOpen })
    act(() => input().focus())
    press('ArrowDown')
    press('ArrowDown')
    expect(options()[1]?.getAttribute('aria-selected')).toBe('true')
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[1]?.id)
    press('ArrowUp')
    expect(options()[0]?.getAttribute('aria-selected')).toBe('true')
    press('Enter')
    expect(onOpen).toHaveBeenCalledWith('http://localhost:3000')
    expect(options()).toHaveLength(0)
  })

  it('opens what was typed when no suggestion is highlighted', () => {
    const onOpen = vi.fn()
    render({ suggestions: SERVERS, onOpen })
    act(() => input().focus())
    type('localhost:3000')
    press('Enter')
    expect(onOpen).toHaveBeenCalledWith('http://localhost:3000/')
  })

  it('opens a suggestion clicked with the mouse', () => {
    const onOpen = vi.fn()
    render({ suggestions: SERVERS, onOpen })
    act(() => input().focus())
    act(() => options()[1]?.click())
    expect(onOpen).toHaveBeenCalledWith('http://localhost:8000')
  })

  it('shows no list without local servers', () => {
    render({ suggestions: [] })
    act(() => input().focus())
    expect(options()).toHaveLength(0)
    expect(input().getAttribute('aria-expanded')).toBe('false')
  })
})

describe('BrowserToolbar pick toggle', () => {
  function toggle(): HTMLButtonElement {
    const element = container.querySelector<HTMLButtonElement>('button[aria-label="Pick element"]')
    if (!element) throw new Error('no pick toggle')
    return element
  }

  it('shows its pressed state and toggles on click', () => {
    const onToggle = vi.fn()
    render({ pick: { pressed: false, disabled: false, onToggle } })
    expect(toggle().getAttribute('aria-pressed')).toBe('false')
    act(() => toggle().click())
    expect(onToggle).toHaveBeenCalledTimes(1)
    render({ pick: { pressed: true, disabled: false, onToggle } })
    expect(toggle().getAttribute('aria-pressed')).toBe('true')
    expect(toggle().hasAttribute('data-pressed')).toBe(true)
  })

  it('is disabled without a page and absent without a pick action', () => {
    render({ pick: { pressed: false, disabled: true, onToggle: vi.fn() } })
    expect(toggle().disabled).toBe(true)
    render()
    expect(container.querySelector('button[aria-label="Pick element"]')).toBeNull()
  })
})
