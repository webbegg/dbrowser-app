import { describe, expect, it } from 'vitest'

import { decodePullRequestListInput } from './pullRequestList'

describe('decodePullRequestListInput', () => {
  it('keeps a well-formed request as sent', () => {
    const input = {
      state: 'open',
      involvement: 'authored',
      filters: {
        draft: 'hide',
        review: 'approved',
        checks: 'failing',
        labels: [['bug'], ['size:S', 'size:XS']],
        excludedLabels: ['wip'],
        author: 'me'
      },
      projectId: 'project-1',
      query: 'sidebar',
      background: true
    }
    expect(decodePullRequestListInput(input)).toEqual(input)
    expect(decodePullRequestListInput({ state: 'all' })).toEqual({ state: 'all' })
  })

  it('refuses anything outside the contract', () => {
    for (const value of [
      null,
      'open',
      { state: 'everything' },
      { state: 'open', involvement: 'mine' },
      { state: 'open', filters: { draft: 'yes' } },
      { state: 'open', filters: { review: 'lgtm' } },
      { state: 'open', filters: { checks: 'green' } },
      { state: 'open', filters: { labels: 'bug' } },
      { state: 'open', filters: { labels: [['x'.repeat(201)]] } },
      { state: 'open', filters: { labels: Array.from({ length: 11 }, () => ['a']) } },
      { state: 'open', filters: { excludedLabels: Array.from({ length: 11 }, () => 'a') } },
      { state: 'open', filters: { author: 7 } },
      { state: 'open', query: 'x'.repeat(201) },
      { state: 'open', projectId: 42 },
      { state: 'open', background: 'yes' }
    ]) {
      expect(() => decodePullRequestListInput(value), JSON.stringify(value)).toThrow(TypeError)
    }
  })
})
