import { describe, expect, it } from 'vitest'

import type { PullRequestCheck, PullRequestCheckBucket } from '@shared/contracts'
import {
  PULL_REQUEST_READ_ONLY_HINT,
  clearPullRequestSelection,
  decodePullRequestSelection,
  isPullRequestReadOnly,
  isSelectedPullRequest,
  orderPullRequestChecks,
  pullRequestCheckBucketPresentation,
  pullRequestChecksRollup,
  pullRequestChecksTruncatedNote,
  pullRequestErrorPresentation,
  pullRequestSelectionFromSearch,
  selectPullRequestSearch,
  shouldCloseDetailOnKey,
  summarizePullRequestChecks
} from './pullRequestDetail.logic'

const ENTRY = { projectId: 'p1', repository: 'owner/repo', number: 7 }

function check(bucket: PullRequestCheckBucket, name: string = bucket): PullRequestCheck {
  return {
    kind: 'check-run',
    name,
    workflow: null,
    bucket,
    description: null,
    url: null,
    required: false
  }
}

describe('decodePullRequestSelection', () => {
  it('keeps a complete, valid selection', () => {
    expect(
      decodePullRequestSelection({
        selectedProjectId: 'p1',
        selectedRepository: 'owner/repo',
        selectedNumber: 7
      })
    ).toEqual({ selectedProjectId: 'p1', selectedRepository: 'owner/repo', selectedNumber: 7 })
  })

  it('reads a number the URL kept as text', () => {
    expect(
      decodePullRequestSelection({
        selectedProjectId: 'p1',
        selectedRepository: 'owner/repo',
        selectedNumber: '42'
      }).selectedNumber
    ).toBe(42)
  })

  it('drops the whole selection when any part is missing or invalid', () => {
    const valid = { selectedProjectId: 'p1', selectedRepository: 'owner/repo', selectedNumber: 7 }
    for (const raw of [
      {},
      { ...valid, selectedProjectId: undefined },
      { ...valid, selectedProjectId: '' },
      { ...valid, selectedProjectId: 'x'.repeat(201) },
      { ...valid, selectedRepository: 'not a repo' },
      { ...valid, selectedRepository: 'owner/repo/extra' },
      { ...valid, selectedNumber: 0 },
      { ...valid, selectedNumber: -3 },
      { ...valid, selectedNumber: 1.5 },
      { ...valid, selectedNumber: '7abc' },
      { ...valid, selectedNumber: Number.MAX_SAFE_INTEGER + 1 }
    ]) {
      expect(decodePullRequestSelection(raw)).toEqual({})
    }
  })
})

describe('selection in the URL', () => {
  it('opens a pull request without touching the list controls', () => {
    const search = { state: 'closed' as const, q: 'fix', labels: ['bug'] }
    expect(selectPullRequestSearch(search, ENTRY)).toEqual({
      state: 'closed',
      q: 'fix',
      labels: ['bug'],
      selectedProjectId: 'p1',
      selectedRepository: 'owner/repo',
      selectedNumber: 7
    })
  })

  it('closes the selection and keeps the list controls', () => {
    const search = selectPullRequestSearch({ state: 'closed' as const, q: 'fix' }, ENTRY)
    expect(clearPullRequestSelection(search)).toEqual({ state: 'closed', q: 'fix' })
  })

  it('reads the selection back as the pull request to show', () => {
    expect(pullRequestSelectionFromSearch(selectPullRequestSearch({}, ENTRY), 'p1')).toEqual(ENTRY)
    expect(pullRequestSelectionFromSearch({}, 'p1')).toBeNull()
  })

  it('never opens a pull request of a workspace that is not the active one', () => {
    const search = selectPullRequestSearch({}, ENTRY)
    expect(pullRequestSelectionFromSearch(search, 'p2')).toBeNull()
    expect(pullRequestSelectionFromSearch(search, null)).toBeNull()
  })

  it('knows which row is the open one', () => {
    expect(isSelectedPullRequest(ENTRY, ENTRY)).toBe(true)
    expect(isSelectedPullRequest(ENTRY, { ...ENTRY, number: 8 })).toBe(false)
    expect(isSelectedPullRequest(ENTRY, { ...ENTRY, projectId: 'p2' })).toBe(false)
    expect(isSelectedPullRequest(null, ENTRY)).toBe(false)
  })
})

describe('shouldCloseDetailOnKey', () => {
  const plain = document_like('DIV')

  it('closes on Escape from the page', () => {
    expect(shouldCloseDetailOnKey({ key: 'Escape', defaultPrevented: false, target: plain })).toBe(
      true
    )
  })

  it('leaves Escape to a field, a popup that handled it, and other keys', () => {
    expect(
      shouldCloseDetailOnKey({
        key: 'Escape',
        defaultPrevented: false,
        target: document_like('INPUT')
      })
    ).toBe(false)
    expect(
      shouldCloseDetailOnKey({
        key: 'Escape',
        defaultPrevented: false,
        target: document_like('TEXTAREA')
      })
    ).toBe(false)
    expect(
      shouldCloseDetailOnKey({
        key: 'Escape',
        defaultPrevented: false,
        target: document_like('DIV', true)
      })
    ).toBe(false)
    expect(shouldCloseDetailOnKey({ key: 'Escape', defaultPrevented: true, target: plain })).toBe(
      false
    )
    expect(shouldCloseDetailOnKey({ key: 'Enter', defaultPrevented: false, target: plain })).toBe(
      false
    )
  })
})

function document_like(tagName: string, isContentEditable = false): EventTarget {
  return { tagName, isContentEditable } as unknown as EventTarget
}

describe('checks presentation', () => {
  it('gives every bucket an icon and a label', () => {
    expect(pullRequestCheckBucketPresentation('passing').label).toBe('Passed')
    expect(pullRequestCheckBucketPresentation('failing').label).toBe('Failed')
    expect(pullRequestCheckBucketPresentation('pending').label).toBe('Running')
    expect(pullRequestCheckBucketPresentation('skipped').label).toBe('Skipped')
    expect(pullRequestCheckBucketPresentation('neutral').label).toBe('Neutral')
    const icons = new Set(
      (['passing', 'failing', 'pending', 'skipped', 'neutral'] as const).map(
        (bucket) => pullRequestCheckBucketPresentation(bucket).Icon
      )
    )
    expect(icons.size).toBe(5)
  })

  it('lists failing checks first, then running ones, then the rest in their order', () => {
    const ordered = orderPullRequestChecks([
      check('passing', 'a'),
      check('pending', 'b'),
      check('skipped', 'c'),
      check('failing', 'd'),
      check('neutral', 'e'),
      check('failing', 'f')
    ])
    expect(ordered.map((item) => item.name)).toEqual(['d', 'f', 'b', 'a', 'c', 'e'])
  })

  it('summarizes the checks the way the rollup reads', () => {
    expect(summarizePullRequestChecks([])).toBe('No checks reported')
    expect(summarizePullRequestChecks([check('failing'), check('passing')])).toBe('1 of 2 failing')
    expect(summarizePullRequestChecks([check('pending'), check('passing')])).toBe('1 of 2 running')
    expect(summarizePullRequestChecks([check('passing'), check('passing')])).toBe(
      'All checks passed'
    )
    expect(summarizePullRequestChecks([check('passing'), check('skipped')])).toBe('1 of 2 passing')
  })

  it('counts only the first page when the checks are truncated, never claiming all passed', () => {
    const page = [check('passing'), check('passing')]
    expect(summarizePullRequestChecks(page, { truncated: true })).toBe('2 of the first 2 passing')
    expect(summarizePullRequestChecks([check('failing'), ...page], { truncated: true })).toBe(
      '1 of the first 3 failing'
    )
    expect(summarizePullRequestChecks([check('pending'), ...page], { truncated: true })).toBe(
      '1 of the first 3 running'
    )
    expect(summarizePullRequestChecks(page, { truncated: false })).toBe('All checks passed')
  })

  it('takes the rollup headline from GitHub and says when there is none', () => {
    expect(pullRequestChecksRollup(null).label).toBe('No checks reported')
    expect(pullRequestChecksRollup('failing').label).toBe('Some checks were not successful')
    expect(pullRequestChecksRollup('passing').label).toBe('All checks have passed')
    expect(pullRequestChecksRollup('pending').label).toBe("Some checks haven't completed yet")
  })

  it('notes a truncated list only when GitHub had more than it sent', () => {
    expect(pullRequestChecksTruncatedNote({ truncated: true })).toBe('Showing the first 100 checks')
    expect(pullRequestChecksTruncatedNote({ truncated: false })).toBeNull()
  })
})

describe('isPullRequestReadOnly', () => {
  it('marks read, triage and no access as read-only', () => {
    expect(isPullRequestReadOnly('read')).toBe(true)
    expect(isPullRequestReadOnly('triage')).toBe(true)
    expect(isPullRequestReadOnly('none')).toBe(true)
  })

  it('leaves write access, and a permission GitHub did not report, unmarked', () => {
    expect(isPullRequestReadOnly('write')).toBe(false)
    expect(isPullRequestReadOnly('maintain')).toBe(false)
    expect(isPullRequestReadOnly('admin')).toBe(false)
    expect(isPullRequestReadOnly(null)).toBe(false)
  })

  it('explains that review actions need write access', () => {
    expect(PULL_REQUEST_READ_ONLY_HINT).toMatch(/write access/)
  })
})

describe('pullRequestErrorPresentation', () => {
  const failed = 'Could not load the pull request'

  it('points both auth errors to connecting GitHub', () => {
    expect(
      pullRequestErrorPresentation({ kind: 'auth_required', message: 'Add a token.' }, failed)
    ).toEqual({ title: 'Connect GitHub', detail: 'Add a token.', connect: true })
    expect(
      pullRequestErrorPresentation({ kind: 'auth_invalid', message: 'Bad credentials.' }, failed)
    ).toEqual({ title: 'GitHub refused the token', detail: 'Bad credentials.', connect: true })
  })

  it('shows when a rate limit resets', () => {
    const retryAt = '2026-10-21T11:30:00Z'
    const presentation = pullRequestErrorPresentation(
      { kind: 'rate_limited', message: 'Slow down.', retryAt },
      failed
    )
    expect(presentation.title).toBe('GitHub rate limit reached')
    expect(presentation.detail).toBe(
      `Slow down. It resets at ${new Date(retryAt).toLocaleTimeString()}.`
    )
    expect(presentation.connect).toBe(false)
  })

  it('says a missing pull request is gone or not in this project', () => {
    expect(
      pullRequestErrorPresentation({ kind: 'not_found', message: 'Not found.' }, failed)
    ).toEqual({
      title: 'Pull request not found',
      detail:
        'It may have been deleted, or it does not belong to this project’s repository. Not found.',
      connect: false
    })
  })

  it('keeps the list’s wording for network and other failures', () => {
    expect(
      pullRequestErrorPresentation(
        { kind: 'network', message: 'Offline.' },
        'Could not load pull requests'
      )
    ).toEqual({ title: 'Could not reach GitHub', detail: 'Offline.', connect: false })
    expect(
      pullRequestErrorPresentation(
        { kind: 'failed', message: 'Boom.' },
        'Could not load pull requests'
      )
    ).toEqual({ title: 'Could not load pull requests', detail: 'Boom.', connect: false })
  })
})
