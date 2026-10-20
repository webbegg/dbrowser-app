import { describe, expect, it } from 'vitest'

import type { DiscoveredLocalServer } from '@shared/contracts/localServers'
import {
  describeLocalServer,
  filterLocalServerSuggestions,
  moveSuggestionIndex,
  otherLocalServers,
  suggestionQuery
} from './localServersStore.logic'

function server(port: number, processName: string | null = 'node'): DiscoveredLocalServer {
  return { host: 'localhost', port, url: `http://localhost:${port}`, processName, pid: port }
}

describe('otherLocalServers', () => {
  it('leaves out the project’s own running dev server', () => {
    const servers = [server(3000), server(5173), server(8080)]
    expect(otherLocalServers(servers, 'http://localhost:5173/').map((s) => s.port)).toEqual([
      3000, 8080
    ])
    expect(otherLocalServers(servers, 'http://127.0.0.1:8080').map((s) => s.port)).toEqual([
      3000, 5173
    ])
  })

  it('keeps every server without a running dev server', () => {
    const servers = [server(3000)]
    expect(otherLocalServers(servers, null)).toBe(servers)
    expect(otherLocalServers(servers, 'not a url')).toEqual(servers)
  })
})

describe('suggestionQuery', () => {
  it('has no query until the user changes the URL bar’s text', () => {
    expect(suggestionQuery('http://localhost:5173/', 'http://localhost:5173/')).toBe('')
    expect(suggestionQuery('  ', '')).toBe('')
    expect(suggestionQuery(' Vite ', 'http://localhost:5173/')).toBe('vite')
  })
})

describe('filterLocalServerSuggestions', () => {
  const servers = [server(3000, 'next-server'), server(5173, 'node'), server(8000, null)]

  it('offers every server without a query', () => {
    expect(filterLocalServerSuggestions(servers, '')).toBe(servers)
  })

  it('matches the host and port, the URL or the process name', () => {
    const ports = (query: string): number[] =>
      filterLocalServerSuggestions(servers, query).map((s) => s.port)
    expect(ports('51')).toEqual([5173])
    expect(ports('localhost:80')).toEqual([8000])
    expect(ports('http://localhost:3')).toEqual([3000])
    expect(ports('next')).toEqual([3000])
    expect(ports('example.com')).toEqual([])
  })
})

describe('moveSuggestionIndex', () => {
  it('cycles through the suggestions and back to the typed text', () => {
    expect(moveSuggestionIndex(-1, 1, 2)).toBe(0)
    expect(moveSuggestionIndex(0, 1, 2)).toBe(1)
    expect(moveSuggestionIndex(1, 1, 2)).toBe(-1)
    expect(moveSuggestionIndex(-1, -1, 2)).toBe(1)
    expect(moveSuggestionIndex(0, -1, 2)).toBe(-1)
  })

  it('stays on the typed text without suggestions', () => {
    expect(moveSuggestionIndex(-1, 1, 0)).toBe(-1)
    expect(moveSuggestionIndex(3, -1, 0)).toBe(-1)
  })
})

describe('describeLocalServer', () => {
  it('names a server by its process, or says it listens', () => {
    expect(describeLocalServer(server(5173, 'node'))).toEqual({
      title: 'node',
      description: 'localhost:5173'
    })
    expect(describeLocalServer(server(8000, null)).title).toBe('Listening')
  })
})
