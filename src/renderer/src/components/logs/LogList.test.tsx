// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { LogList } from './LogList'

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

function render(items: number[]): void {
  act(() =>
    root.render(
      <LogList
        items={items}
        itemKey={(item) => item}
        renderItem={(item) => <span>{item}</span>}
        dropped={0}
        empty={<p>Empty</p>}
      />
    )
  )
}

/** jsdom has no layout: the list reports a fixed content and viewport height. */
function list(): HTMLElement {
  const element = container.querySelector<HTMLElement>('[data-log-list]')
  if (!element) throw new Error('missing list')
  Object.defineProperty(element, 'scrollHeight', { value: 1000, configurable: true })
  Object.defineProperty(element, 'clientHeight', { value: 200, configurable: true })
  return element
}

describe('LogList', () => {
  it('follows new entries while at the bottom, and stays put once scrolled up', () => {
    render([1])
    const element = list()
    render([1, 2])
    expect(element.scrollTop).toBe(1000)

    act(() => {
      element.scrollTop = 100
      element.dispatchEvent(new Event('scroll'))
    })
    render([1, 2, 3])
    expect(element.scrollTop).toBe(100)

    act(() => {
      element.scrollTop = 800
      element.dispatchEvent(new Event('scroll'))
    })
    render([1, 2, 3, 4])
    expect(element.scrollTop).toBe(1000)
  })

  it('shows the empty state without entries', () => {
    render([])
    expect(container.textContent).toBe('Empty')
  })
})
