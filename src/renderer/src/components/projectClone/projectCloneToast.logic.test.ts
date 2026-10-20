import { describe, expect, it } from 'vitest'

import type { ProjectCloneSnapshot } from '@shared/contracts'
import { cloneToastRenderKey, describeCloneToast } from './projectCloneToast.logic'

function clone(overrides: Partial<ProjectCloneSnapshot> = {}): ProjectCloneSnapshot {
  return {
    cloneId: 'clone-1',
    remoteUrl: 'https://github.com/octocat/app.git',
    destinationPath: '/Users/me/projects/app',
    phase: 'running',
    stage: 'receiving',
    percent: 45,
    detail: '12.3 MiB | 5.0 MiB/s',
    error: null,
    projectId: null,
    startedAt: '2026-10-14T12:00:00.000Z',
    endedAt: null,
    sequence: 3,
    ...overrides
  }
}

describe('describeCloneToast', () => {
  it('shows a running clone with its progress and a Cancel action', () => {
    expect(describeCloneToast(clone())).toEqual({
      type: 'loading',
      title: 'Cloning app',
      description: 'Receiving objects · 45% · 12.3 MiB | 5.0 MiB/s',
      percent: 45,
      timeout: 0,
      action: { kind: 'cancel', label: 'Cancel' }
    })
  })

  it('settles a done clone into a success toast that opens the project', () => {
    expect(
      describeCloneToast(clone({ phase: 'done', percent: 100, projectId: 'project-1' }))
    ).toEqual({
      type: 'success',
      title: 'Cloned app',
      description: '/Users/me/projects/app',
      percent: null,
      timeout: 8_000,
      action: { kind: 'open', label: 'Open project' }
    })
  })

  it('offers Retry with the error after a failure', () => {
    expect(
      describeCloneToast(clone({ phase: 'failed', error: 'fatal: repository not found' }))
    ).toEqual({
      type: 'error',
      title: 'Failed to clone app',
      description: 'fatal: repository not found',
      percent: null,
      timeout: 0,
      action: { kind: 'retry', label: 'Retry' }
    })
    expect(describeCloneToast(clone({ phase: 'failed', error: null })).description).toBe(
      'The clone failed.'
    )
  })

  it('offers Retry after a cancel', () => {
    expect(describeCloneToast(clone({ phase: 'cancelled' }))).toMatchObject({
      type: 'info',
      title: 'Cancelled cloning app',
      description: '/Users/me/projects/app',
      action: { kind: 'retry', label: 'Retry' }
    })
  })
})

describe('cloneToastRenderKey', () => {
  it('changes only when what the toast shows changes', () => {
    expect(cloneToastRenderKey(clone())).toBe(cloneToastRenderKey(clone({ sequence: 9 })))
    expect(cloneToastRenderKey(clone())).not.toBe(cloneToastRenderKey(clone({ percent: 46 })))
    expect(cloneToastRenderKey(clone({ phase: 'done' }))).not.toBe(
      cloneToastRenderKey(clone({ phase: 'done', projectId: 'project-1' }))
    )
  })
})
