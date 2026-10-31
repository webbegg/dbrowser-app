import { describe, expect, it } from 'vitest'

import type { Project, WorkspaceSwitchPreview } from '@shared/contracts'
import {
  describeLauncherAction,
  listLauncherWorkspaces,
  moveLauncherSelection,
  selectLauncherWorkspace
} from './workspaceLauncher.logic'

function project(id: string, title: string, workspaceRoot: string, lastOpenedAt: string): Project {
  return { id, title, workspaceRoot, createdAt: '2026-01-01T00:00:00.000Z', lastOpenedAt }
}

const WEB = project('web', 'web', '/code/shop/web', '2026-10-30T10:00:00.000Z')
const API = project('api', 'api', '/code/shop/api', '2026-10-31T09:00:00.000Z')
const DOCS = project('docs', 'Dócs', '/notes/handbook', '2026-10-01T09:00:00.000Z')

function preview(closes: WorkspaceSwitchPreview['closes']): WorkspaceSwitchPreview {
  const blockers = closes.filter(
    (entry): entry is WorkspaceSwitchPreview['blockers'][number] =>
      entry === 'devServer' || entry === 'busyTerminal' || entry === 'agentDriving'
  )
  return { from: 'web', to: 'api', closes, blockers, needsConfirm: blockers.length > 0 }
}

describe('listLauncherWorkspaces', () => {
  it('lists the most recently opened first', () => {
    expect(listLauncherWorkspaces([WEB, DOCS, API], '').map((p) => p.id)).toEqual([
      'api',
      'web',
      'docs'
    ])
  })

  it('filters by title or folder, ignoring case and accents', () => {
    expect(listLauncherWorkspaces([WEB, DOCS, API], 'shop').map((p) => p.id)).toEqual([
      'api',
      'web'
    ])
    expect(listLauncherWorkspaces([WEB, DOCS, API], 'DOCS').map((p) => p.id)).toEqual(['docs'])
    expect(listLauncherWorkspaces([WEB, DOCS, API], 'handbook').map((p) => p.id)).toEqual(['docs'])
  })
})

describe('selectLauncherWorkspace', () => {
  const list = [API, WEB, DOCS]

  it('starts on the most recent workspace that is not the active one', () => {
    expect(selectLauncherWorkspace(list, null, 'api')?.id).toBe('web')
    expect(selectLauncherWorkspace(list, null, null)?.id).toBe('api')
  })

  it('keeps the picked workspace while the search still lists it', () => {
    expect(selectLauncherWorkspace(list, 'docs', 'api')?.id).toBe('docs')
    expect(selectLauncherWorkspace([API, WEB], 'docs', 'api')?.id).toBe('web')
  })

  it('falls back to the active one when it is all there is, and to nothing when empty', () => {
    expect(selectLauncherWorkspace([API], null, 'api')?.id).toBe('api')
    expect(selectLauncherWorkspace([], null, 'api')).toBeNull()
  })
})

describe('moveLauncherSelection', () => {
  it('moves through the list and stops at its ends', () => {
    const list = [API, WEB, DOCS]
    expect(moveLauncherSelection(list, 'api', 1)).toBe('web')
    expect(moveLauncherSelection(list, 'docs', 1)).toBe('docs')
    expect(moveLauncherSelection(list, 'api', -1)).toBe('api')
    expect(moveLauncherSelection([], null, 1)).toBeNull()
  })
})

describe('describeLauncherAction', () => {
  it('goes back to the active workspace without stopping anything', () => {
    expect(describeLauncherAction({ selected: WEB, active: WEB, preview: null })).toEqual({
      label: 'Back to web',
      notice: null,
      ready: true
    })
  })

  it('opens a workspace when none is active', () => {
    expect(describeLauncherAction({ selected: API, active: null, preview: null })).toEqual({
      label: 'Open api',
      notice: null,
      ready: true
    })
  })

  it('waits for the preview before leaving the active workspace', () => {
    expect(
      describeLauncherAction({ selected: API, active: WEB, preview: { status: 'loading' } })
    ).toMatchObject({ label: 'Open api', ready: false })
  })

  it('names the stop in the button when busy work would stop', () => {
    expect(
      describeLauncherAction({
        selected: API,
        active: WEB,
        preview: { status: 'ready', preview: preview(['devServer', 'idleTerminals', 'browser']) }
      })
    ).toEqual({
      label: 'Stop web and open api',
      notice: {
        kind: 'stops',
        heading: 'Leaving web stops:',
        items: ['The dev server', 'Idle terminals', 'The browser']
      },
      ready: true
    })
  })

  it('lists what stops quietly but just opens when nothing is busy', () => {
    expect(
      describeLauncherAction({
        selected: API,
        active: WEB,
        preview: { status: 'ready', preview: preview(['browser']) }
      })
    ).toEqual({
      label: 'Open api',
      notice: { kind: 'stops', heading: 'Leaving web stops:', items: ['The browser'] },
      ready: true
    })
  })

  it('says when nothing is running in the active workspace', () => {
    expect(
      describeLauncherAction({
        selected: API,
        active: WEB,
        preview: { status: 'ready', preview: preview([]) }
      })
    ).toEqual({
      label: 'Open api',
      notice: { kind: 'quiet', text: 'Nothing is running in web.' },
      ready: true
    })
  })

  it('still opens when the preview could not be read, leaving the asking to the switch', () => {
    expect(
      describeLauncherAction({ selected: API, active: WEB, preview: { status: 'failed' } })
    ).toEqual({
      label: 'Open api',
      notice: { kind: 'quiet', text: 'Could not check what is running in web.' },
      ready: true
    })
  })
})
