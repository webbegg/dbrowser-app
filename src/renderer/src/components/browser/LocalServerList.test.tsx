// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { DiscoveredLocalServer } from '@shared/contracts/localServers'
import { LocalServerList } from './LocalServerList'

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

describe('LocalServerList', () => {
  it('lists each server by process name and address, and opens the one clicked', () => {
    const onOpen = vi.fn()
    act(() =>
      root.render(
        <LocalServerList
          servers={[server(3000, 'next-server'), server(8000, null)]}
          onOpen={onOpen}
        />
      )
    )
    expect(container.querySelector('h2')?.textContent).toBe('Local servers')
    const rows = [...container.querySelectorAll('button')]
    expect(rows.map((row) => row.textContent)).toEqual([
      'next-serverlocalhost:3000',
      'Listeninglocalhost:8000'
    ])
    act(() => rows[1]?.click())
    expect(onOpen).toHaveBeenCalledWith('http://localhost:8000')
  })

  it('renders nothing without servers', () => {
    act(() => root.render(<LocalServerList servers={[]} onOpen={vi.fn()} />))
    expect(container.innerHTML).toBe('')
  })
})
