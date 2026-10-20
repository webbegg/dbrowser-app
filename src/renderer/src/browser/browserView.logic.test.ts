import { describe, expect, it } from 'vitest'

import { detachedPreviewState, type PreviewState } from '@shared/contracts/preview'
import {
  autoLoadDecision,
  browserOverlay,
  crashRecoveryAction,
  describeLoadFailure,
  displayedPageUrl,
  isBlankPage
} from './browserView.logic'

function page(overrides: Partial<PreviewState> = {}): PreviewState {
  return {
    ...detachedPreviewState('project-1'),
    attached: true,
    url: 'http://localhost:5173/',
    ...overrides
  }
}

describe('isBlankPage and displayedPageUrl', () => {
  it('treats an empty URL and about:blank as no page', () => {
    expect(isBlankPage('')).toBe(true)
    expect(isBlankPage('about:blank')).toBe(true)
    expect(isBlankPage('http://localhost:5173/')).toBe(false)
    expect(displayedPageUrl(page({ url: 'about:blank' }))).toBe('')
    expect(displayedPageUrl(page())).toBe('http://localhost:5173/')
  })

  it('shows the URL that failed to load', () => {
    const failure = {
      url: 'http://localhost:3000/',
      code: -102,
      description: 'ERR_CONNECTION_REFUSED'
    }
    expect(displayedPageUrl(page({ url: 'about:blank', failure }))).toBe('http://localhost:3000/')
  })
})

describe('browserOverlay', () => {
  it('shows the page once one is loaded', () => {
    expect(browserOverlay({ state: page(), error: null })).toBe('page')
  })

  it('shows the empty state while no page is loaded', () => {
    expect(browserOverlay({ state: page({ url: '' }), error: null })).toBe('empty')
    expect(
      browserOverlay({
        state: page({ url: 'about:blank', loading: true }),
        error: null
      })
    ).toBe('empty')
    expect(
      browserOverlay({
        state: detachedPreviewState('project-1'),
        error: null
      })
    ).toBe('empty')
  })

  it('prefers a crash, then a failed load, over the page', () => {
    const failure = {
      url: 'http://localhost:5173/',
      code: -102,
      description: 'ERR_CONNECTION_REFUSED'
    }
    expect(browserOverlay({ state: page({ failure }), error: null })).toBe('unreachable')
    expect(browserOverlay({ state: page({ failure, crashed: true }), error: null })).toBe('crashed')
  })

  it('reports a browser that could not start', () => {
    expect(
      browserOverlay({
        state: detachedPreviewState('project-1'),
        error: 'Unknown project.'
      })
    ).toBe('unavailable')
    expect(
      browserOverlay({
        state: detachedPreviewState('project-1'),
        error: 'The browser view was refused.'
      })
    ).toBe('unavailable')
  })

  it('ignores a stale error once the guest is attached', () => {
    expect(browserOverlay({ state: page(), error: 'Old failure.' })).toBe('page')
  })
})

describe('autoLoadDecision', () => {
  const base = {
    attached: true,
    devServerUrl: 'http://localhost:5173/',
    handledUrl: null,
    homeUrl: null,
    pageUrl: 'about:blank',
    failureUrl: null
  }

  it('waits until the guest is registered and the dev server runs', () => {
    expect(autoLoadDecision({ ...base, attached: false })).toEqual({ kind: 'wait' })
    expect(autoLoadDecision({ ...base, devServerUrl: null })).toEqual({ kind: 'wait' })
  })

  it('loads the dev server URL into an empty browser', () => {
    expect(autoLoadDecision(base)).toEqual({ kind: 'navigate', url: 'http://localhost:5173/' })
    expect(autoLoadDecision({ ...base, pageUrl: '' })).toEqual({
      kind: 'navigate',
      url: 'http://localhost:5173/'
    })
  })

  it('handles each run once', () => {
    expect(autoLoadDecision({ ...base, handledUrl: 'http://localhost:5173/' })).toEqual({
      kind: 'wait'
    })
  })

  it('retries the failed page of the dev server, keeping its path', () => {
    expect(
      autoLoadDecision({
        ...base,
        homeUrl: 'http://localhost:5173/',
        pageUrl: 'about:blank',
        failureUrl: 'http://localhost:5173/settings'
      })
    ).toEqual({ kind: 'navigate', url: 'http://localhost:5173/settings' })
  })

  it('follows the dev server to a new port when the browser was on the old one', () => {
    const moved = {
      ...base,
      devServerUrl: 'http://localhost:5174/',
      homeUrl: 'http://localhost:5173/'
    }
    expect(autoLoadDecision({ ...moved, pageUrl: 'http://localhost:5173/a' })).toEqual({
      kind: 'navigate',
      url: 'http://localhost:5174/'
    })
    expect(
      autoLoadDecision({ ...moved, pageUrl: '', failureUrl: 'http://localhost:5173/a' })
    ).toEqual({ kind: 'navigate', url: 'http://localhost:5174/' })
  })

  it('leaves a live dev server page alone (its client reconnects)', () => {
    expect(
      autoLoadDecision({
        ...base,
        homeUrl: 'http://localhost:5173/',
        pageUrl: 'http://localhost:5173/settings'
      })
    ).toEqual({ kind: 'skip' })
  })

  it('never takes the browser away from a page the user opened elsewhere', () => {
    expect(
      autoLoadDecision({
        ...base,
        homeUrl: 'http://localhost:5173/',
        pageUrl: 'https://example.com/'
      })
    ).toEqual({ kind: 'skip' })
    expect(
      autoLoadDecision({ ...base, pageUrl: 'about:blank', failureUrl: 'https://example.invalid/' })
    ).toEqual({ kind: 'skip' })
  })
})

describe('crashRecoveryAction', () => {
  it('reloads a crashed guest that is still attached, and remounts a gone one', () => {
    expect(crashRecoveryAction(page({ crashed: true }))).toBe('reload')
    expect(crashRecoveryAction(page({ crashed: true, attached: false }))).toBe('remount')
  })
})

describe('describeLoadFailure', () => {
  it('names the host and a friendly reason for known Chromium errors', () => {
    expect(
      describeLoadFailure({
        url: 'http://localhost:5173/a',
        code: -102,
        description: 'ERR_CONNECTION_REFUSED'
      })
    ).toEqual({
      host: 'localhost:5173',
      reason: 'Connection refused',
      label: 'ERR_CONNECTION_REFUSED'
    })
  })

  it('falls back to the raw description, then to the code', () => {
    expect(
      describeLoadFailure({ url: 'not a url', code: -999, description: 'ERR_SOMETHING' })
    ).toEqual({ host: 'not a url', reason: 'ERR_SOMETHING', label: 'ERR_SOMETHING' })
    expect(describeLoadFailure({ url: 'https://a.test/', code: -7, description: '' })).toEqual({
      host: 'a.test',
      reason: 'Network error',
      label: 'ERR_7'
    })
  })
})
