import { describe, expect, it } from 'vitest'

import {
  createActiveWorkspaceService,
  type ActiveWorkspaceService,
  type WorkspaceRunningReaders
} from './activeWorkspaceService'

interface Running {
  devServer: boolean
  busyTerminals: number
  idleTerminals: number
  agentDriving: boolean
  browser: boolean
  prReview: boolean
}

const QUIET: Running = {
  devServer: false,
  busyTerminals: 0,
  idleTerminals: 0,
  agentDriving: false,
  browser: false,
  prReview: false
}

/** A service over fake ports: projects, persisted id, running readers and teardowns. */
function harness(
  options: {
    projects?: string[]
    persisted?: string | null
    running?: Record<string, Partial<Running>>
    failing?: Partial<Record<string, Error>>
  } = {}
): {
  service: ActiveWorkspaceService
  teardowns: string[]
  saved: (string | null)[]
  events: (string | null)[]
  /** Teardown steps and project removals, in the order they ran. */
  log: string[]
} {
  const projects = new Set(options.projects ?? ['web', 'api'])
  const running = (projectId: string): Running => ({
    ...QUIET,
    ...options.running?.[projectId]
  })
  const teardowns: string[] = []
  const saved: (string | null)[] = []
  const events: (string | null)[] = []
  const log: string[] = []
  const step = (name: string) => async (projectId: string) => {
    teardowns.push(`${name}:${projectId}`)
    log.push(`${name}:${projectId}`)
    const failure = options.failing?.[name]
    if (failure) throw failure
  }
  const readers: WorkspaceRunningReaders = {
    devServerRunning: async (projectId) => running(projectId).devServer,
    terminals: async (projectId) => ({
      busy: running(projectId).busyTerminals,
      idle: running(projectId).idleTerminals
    }),
    agentDriving: (projectId) => running(projectId).agentDriving,
    browserOpen: (projectId) => running(projectId).browser,
    prReviewOpen: (projectId) => running(projectId).prReview
  }
  const service = createActiveWorkspaceService({
    storage: {
      load: async () => options.persisted ?? null,
      save: async (projectId) => {
        saved.push(projectId)
      }
    },
    projectExists: async (projectId) => projects.has(projectId),
    removeProject: async (projectId) => {
      log.push(`remove:${projectId}`)
      return projects.delete(projectId)
    },
    running: readers,
    teardown: {
      automation: step('automation'),
      browser: step('browser'),
      devServer: step('devServer'),
      terminals: step('terminals'),
      prReview: step('prReview')
    },
    warn: () => undefined
  })
  service.subscribe((projectId) => events.push(projectId))
  return { service, teardowns, saved, events, log }
}

describe('createActiveWorkspaceService.busy', () => {
  it('reads the busy work of the active workspace, stopping nothing', async () => {
    const { service, teardowns, events } = harness({
      persisted: 'web',
      running: { web: { devServer: true, busyTerminals: 1, idleTerminals: 2, browser: true } }
    })

    expect(await service.busy()).toEqual({
      activeProjectId: 'web',
      busy: ['devServer', 'busyTerminal']
    })
    expect(await service.get()).toBe('web')
    expect(teardowns).toEqual([])
    expect(events).toEqual([])
  })

  it('reads nothing busy for a quiet workspace or none', async () => {
    const quiet = harness({ persisted: 'web', running: { web: { idleTerminals: 1 } } })
    expect(await quiet.service.busy()).toEqual({ activeProjectId: 'web', busy: [] })

    const none = harness({ running: { web: { devServer: true } } })
    expect(await none.service.busy()).toEqual({ activeProjectId: null, busy: [] })
  })
})

describe('createActiveWorkspaceService.preview', () => {
  it('asks first when the active workspace runs a dev server', async () => {
    const { service } = harness({ persisted: 'web', running: { web: { devServer: true } } })

    expect(await service.preview('api')).toEqual({
      from: 'web',
      to: 'api',
      closes: ['devServer'],
      blockers: ['devServer'],
      needsConfirm: true
    })
  })

  it('lists idle terminals, the browser and a pull request review without asking', async () => {
    const { service } = harness({
      persisted: 'web',
      running: { web: { idleTerminals: 2, browser: true, prReview: true } }
    })

    expect(await service.preview('api')).toEqual({
      from: 'web',
      to: 'api',
      closes: ['idleTerminals', 'browser', 'prReview'],
      blockers: [],
      needsConfirm: false
    })
  })

  it('names every busy blocker, in a fixed order', async () => {
    const { service } = harness({
      persisted: 'web',
      running: {
        web: {
          devServer: true,
          busyTerminals: 1,
          idleTerminals: 1,
          agentDriving: true,
          browser: true
        }
      }
    })

    expect(await service.preview(null)).toEqual({
      from: 'web',
      to: null,
      closes: ['devServer', 'busyTerminal', 'idleTerminals', 'agentDriving', 'browser'],
      blockers: ['devServer', 'busyTerminal', 'agentDriving'],
      needsConfirm: true
    })
  })
})

describe('createActiveWorkspaceService.switchTo', () => {
  it('stops every part of the previous workspace once, then makes the target active', async () => {
    const { service, teardowns, saved, events } = harness({ persisted: 'web' })

    const result = await service.switchTo('api')

    expect(result).toEqual({ activeProjectId: 'api', failures: [] })
    expect(teardowns).toEqual([
      'automation:web',
      'browser:web',
      'devServer:web',
      'terminals:web',
      'prReview:web'
    ])
    expect(await service.get()).toBe('api')
    expect(saved).toEqual(['api'])
    expect(events).toEqual(['api'])
  })

  it('closes nothing when switching to the active workspace', async () => {
    const { service, teardowns, saved, events } = harness({
      persisted: 'web',
      running: { web: { devServer: true, busyTerminals: 1, browser: true } }
    })

    expect(await service.preview('web')).toEqual({
      from: 'web',
      to: 'web',
      closes: [],
      blockers: [],
      needsConfirm: false
    })
    expect(await service.switchTo('web')).toEqual({ activeProjectId: 'web', failures: [] })
    expect(teardowns).toEqual([])
    expect(saved).toEqual([])
    expect(events).toEqual([])
  })

  it('reports a failed teardown step and still ends on the target alone', async () => {
    const { service, teardowns, events } = harness({
      persisted: 'web',
      failing: { devServer: new Error('kill failed') }
    })

    const result = await service.switchTo('api')

    expect(result).toEqual({
      activeProjectId: 'api',
      failures: [{ step: 'devServer', message: 'kill failed' }]
    })
    expect(teardowns).toEqual([
      'automation:web',
      'browser:web',
      'devServer:web',
      'terminals:web',
      'prReview:web'
    ])
    expect(await service.get()).toBe('api')
    expect(events).toEqual(['api'])
  })

  it('switches to no active workspace', async () => {
    const { service, teardowns, saved } = harness({ persisted: 'web' })

    expect(await service.switchTo(null)).toEqual({ activeProjectId: null, failures: [] })
    expect(teardowns).toHaveLength(5)
    expect(await service.get()).toBeNull()
    expect(saved).toEqual([null])
  })

  it('refuses an unknown project and leaves everything running', async () => {
    const { service, teardowns, saved } = harness({ persisted: 'web' })

    await expect(service.switchTo('gone')).rejects.toThrow('Project not found')
    expect(teardowns).toEqual([])
    expect(saved).toEqual([])
    expect(await service.get()).toBe('web')
  })

  it('starts from nothing active and stops nothing on the first switch', async () => {
    const { service, teardowns } = harness()

    expect(await service.preview('web')).toMatchObject({ from: null, closes: [] })
    await service.switchTo('web')
    expect(teardowns).toEqual([])
    expect(await service.get()).toBe('web')
  })
})

describe('createActiveWorkspaceService with overlapping switches', () => {
  it('runs them one after another, each stopping what the previous one opened', async () => {
    const { service, teardowns, events } = harness({
      projects: ['web', 'api', 'docs'],
      persisted: 'web'
    })

    await Promise.all([service.switchTo('api'), service.switchTo('docs')])

    expect(teardowns.filter((entry) => entry.startsWith('terminals:'))).toEqual([
      'terminals:web',
      'terminals:api'
    ])
    expect(events).toEqual(['api', 'docs'])
    expect(await service.get()).toBe('docs')
  })
})

describe('createActiveWorkspaceService.whileActive', () => {
  it("runs work for the active workspace only, returning the work's result", async () => {
    const { service } = harness({ persisted: 'web' })
    let ran = 0
    const work = async (): Promise<string> => {
      ran += 1
      return 'opened'
    }

    expect(await service.whileActive('web', work)).toBe('opened')
    expect(await service.whileActive('api', work)).toBeNull()
    expect(ran).toBe(1)
  })

  it('waits for a switch in flight and judges against the workspace it leaves active', async () => {
    const { service, log } = harness({ persisted: 'web' })

    const switching = service.switchTo('api')
    const forWeb = service.whileActive('web', async () => log.push('run:web'))
    const forApi = service.whileActive('api', async () => log.push('run:api'))

    await switching
    expect(await forWeb).toBeNull()
    expect(await forApi).not.toBeNull()
    expect(log).toEqual([
      'automation:web',
      'browser:web',
      'devServer:web',
      'terminals:web',
      'prReview:web',
      'run:api'
    ])
  })

  it('holds a switch requested while the work runs until the work ends', async () => {
    const { service, log } = harness({ persisted: 'web' })
    let finish = (): void => undefined
    const opened = new Promise<void>((resolve) => {
      finish = resolve
    })

    const work = service.whileActive('web', async () => {
      log.push('open:web')
      await opened
      log.push('opened:web')
    })
    const switching = service.switchTo('api')
    await Promise.resolve()
    finish()
    await Promise.all([work, switching])

    expect(log.slice(0, 3)).toEqual(['open:web', 'opened:web', 'automation:web'])
    expect(await service.get()).toBe('api')
  })

  it('keeps later switches running after the work fails', async () => {
    const { service } = harness({ persisted: 'web' })

    const failing = service.whileActive('web', async () => {
      throw new Error('spawn failed')
    })

    await expect(failing).rejects.toThrow('spawn failed')
    expect((await service.switchTo('api')).activeProjectId).toBe('api')
  })
})

describe('createActiveWorkspaceService on launch', () => {
  it('restores the last active workspace and starts or stops nothing', async () => {
    const { service, teardowns, saved, events } = harness({ persisted: 'api' })

    expect(await service.get()).toBe('api')
    expect(teardowns).toEqual([])
    expect(saved).toEqual([])
    expect(events).toEqual([])
  })

  it('clears a persisted workspace whose project is gone', async () => {
    const { service, saved } = harness({ persisted: 'removed' })

    expect(await service.get()).toBeNull()
    expect(saved).toEqual([null])
  })
})

describe('createActiveWorkspaceService.removeWorkspace', () => {
  it('stops the active workspace before removing it and ends with none active', async () => {
    const { service, saved, events, log } = harness({ persisted: 'web' })

    expect(await service.removeWorkspace('web')).toBe(true)

    expect(log).toEqual([
      'automation:web',
      'browser:web',
      'devServer:web',
      'terminals:web',
      'prReview:web',
      'remove:web'
    ])
    expect(await service.get()).toBeNull()
    expect(saved).toEqual([null])
    expect(events).toEqual([null])
  })

  it('removes an inactive workspace without stopping or changing the active one', async () => {
    const { service, saved, events, log } = harness({
      persisted: 'web',
      running: { web: { devServer: true } }
    })

    expect(await service.removeWorkspace('api')).toBe(true)

    expect(log).toEqual(['remove:api'])
    expect(await service.get()).toBe('web')
    expect(saved).toEqual([])
    expect(events).toEqual([])
  })

  it('does not pick another workspace after removing the active one', async () => {
    const { service, events } = harness({ projects: ['web', 'api', 'docs'], persisted: 'api' })

    await service.removeWorkspace('api')

    expect(await service.get()).toBeNull()
    expect(events).toEqual([null])
  })

  it('lets a switch requested during the removal start only after it', async () => {
    const { service, log } = harness({ persisted: 'web' })

    const removal = service.removeWorkspace('web')
    const switchBack = service.switchTo('web')

    expect(await removal).toBe(true)
    await expect(switchBack).rejects.toThrow('Project not found')
    expect(log.at(-1)).toBe('remove:web')
    expect(await service.get()).toBeNull()
  })
})
