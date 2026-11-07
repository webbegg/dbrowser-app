import { describe, expect, it } from 'vitest'

import type { PreviewNetworkEntry } from '@shared/contracts/previewNetwork'
import { lastNavigationSeq, networkUrlLabel } from './network.logic'

function entry(seq: number, resourceType: string): PreviewNetworkEntry {
  return {
    seq,
    requestId: seq,
    method: 'GET',
    url: `http://localhost:5173/${seq}`,
    resourceType,
    startTime: 0,
    endTime: 1,
    pending: false,
    statusCode: 200,
    statusLine: 'HTTP/1.1 200 OK',
    fromCache: false,
    error: null,
    requestHeaders: [],
    responseHeaders: []
  }
}

describe('networkUrlLabel', () => {
  const page = 'http://localhost:5173/dashboard'

  it("shows only the path, query and hash of a URL on the page's origin", () => {
    expect(networkUrlLabel('http://localhost:5173/', page)).toBe('/')
    expect(networkUrlLabel('http://localhost:5173/api/todos?page=2#top', page)).toBe(
      '/api/todos?page=2#top'
    )
  })

  it('keeps the full URL for another origin', () => {
    expect(networkUrlLabel('http://localhost:3000/api', page)).toBe('http://localhost:3000/api')
    expect(networkUrlLabel('https://cdn.example.com/lib.js', page)).toBe(
      'https://cdn.example.com/lib.js'
    )
  })

  it('keeps the full URL when the page URL is empty or not a URL', () => {
    expect(networkUrlLabel('http://localhost:5173/api', '')).toBe('http://localhost:5173/api')
    expect(networkUrlLabel('http://localhost:5173/api', 'not a url')).toBe(
      'http://localhost:5173/api'
    )
  })

  it('keeps a request URL that does not parse', () => {
    expect(networkUrlLabel('data:oops', page)).toBe('data:oops')
    expect(networkUrlLabel('::bad::', page)).toBe('::bad::')
  })
})

describe('lastNavigationSeq', () => {
  it('is the seq of the newest main-frame request', () => {
    expect(
      lastNavigationSeq([
        entry(1, 'mainFrame'),
        entry(2, 'xhr'),
        entry(3, 'mainFrame'),
        entry(4, 'xhr')
      ])
    ).toBe(3)
  })

  it('ignores sub-frame requests', () => {
    expect(lastNavigationSeq([entry(1, 'mainFrame'), entry(2, 'subFrame')])).toBe(1)
  })

  it('is 0 when there is no main-frame request', () => {
    expect(lastNavigationSeq([])).toBe(0)
    expect(lastNavigationSeq([entry(1, 'xhr'), entry(2, 'subFrame')])).toBe(0)
  })
})
