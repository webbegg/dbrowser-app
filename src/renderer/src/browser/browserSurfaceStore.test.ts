import { describe, expect, it } from 'vitest'

import { acquireBrowserSurface, createBrowserSurfaceStore } from './browserSurfaceStore'

const RECT = { x: 0, y: 52, width: 800, height: 600 }

describe('browserSurfaceStore', () => {
  it('keeps only the active workspace browser open', () => {
    const store = createBrowserSurfaceStore()
    acquireBrowserSurface(store, 'project-1').present(RECT, true)
    acquireBrowserSurface(store, 'project-2')
    store.getState().retainOnly('project-2')
    expect(store.getState().openedProjectIds).toEqual(['project-2'])
    expect(store.getState().surfaces['project-1']).toBeUndefined()
    store.getState().retainOnly(null)
    expect(store.getState().openedProjectIds).toEqual([])
  })

  it('opens a project the first time a slot claims it, once', () => {
    const store = createBrowserSurfaceStore()
    const first = acquireBrowserSurface(store, 'project-1')
    first.release()
    acquireBrowserSurface(store, 'project-2')
    acquireBrowserSurface(store, 'project-1')
    expect(store.getState().openedProjectIds).toEqual(['project-1', 'project-2'])
  })

  it('presents the rect of the slot that owns the surface', () => {
    const store = createBrowserSurfaceStore()
    const lease = acquireBrowserSurface(store, 'project-1')
    expect(store.getState().surfaces['project-1']).toEqual({ rect: null, visible: false })
    expect(lease.present(RECT, true)).toBe(true)
    expect(store.getState().surfaces['project-1']).toEqual({ rect: RECT, visible: true })
  })

  it('hides the surface when its slot releases it, keeping the last rect', () => {
    const store = createBrowserSurfaceStore()
    const lease = acquireBrowserSurface(store, 'project-1')
    lease.present(RECT, true)
    lease.release()
    expect(store.getState().surfaces['project-1']).toEqual({ rect: RECT, visible: false })
    expect(lease.present(RECT, true)).toBe(false)
  })

  it('lets a newer slot take over, and ignores the older one afterwards', () => {
    const store = createBrowserSurfaceStore()
    const older = acquireBrowserSurface(store, 'project-1')
    older.present(RECT, true)
    const newer = acquireBrowserSurface(store, 'project-1')
    newer.present({ ...RECT, width: 400 }, true)
    expect(older.present(RECT, true)).toBe(false)
    older.release()
    expect(store.getState().surfaces['project-1']).toEqual({
      rect: { ...RECT, width: 400 },
      visible: true
    })
  })

  it('does not store an unchanged presentation again', () => {
    const store = createBrowserSurfaceStore()
    const lease = acquireBrowserSurface(store, 'project-1')
    lease.present(RECT, true)
    const before = store.getState().surfaces
    lease.present({ ...RECT }, true)
    expect(store.getState().surfaces).toBe(before)
  })

  it('counts remounts per project', () => {
    const store = createBrowserSurfaceStore()
    expect(store.getState().generations['project-1'] ?? 0).toBe(0)
    store.getState().remount('project-1')
    store.getState().remount('project-1')
    expect(store.getState().generations['project-1']).toBe(2)
  })

  it('forgets a removed project', () => {
    const store = createBrowserSurfaceStore()
    const lease = acquireBrowserSurface(store, 'project-1')
    lease.present(RECT, true)
    store.getState().remount('project-1')
    store.getState().forget('project-1')
    expect(store.getState().openedProjectIds).toEqual([])
    expect(store.getState().surfaces['project-1']).toBeUndefined()
    expect(store.getState().generations['project-1']).toBeUndefined()
    expect(lease.present(RECT, true)).toBe(false)
  })
})
