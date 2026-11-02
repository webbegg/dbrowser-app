import { describe, expect, it, vi } from 'vitest'

import type { CommandPaletteActionItem, CommandPaletteSubmenuItem } from './CommandPalette.logic'
import type { Project } from '@shared/contracts'
import {
  ADD_PROJECT_PROVIDER_SOURCES,
  RECENT_PROJECT_LIMIT,
  buildAddProjectSourceGroups,
  buildProjectItems,
  buildRootActionItems,
  type RootActionHandlers
} from './CommandPalette.items'

function handlers(overrides: Partial<RootActionHandlers> = {}): RootActionHandlers {
  return {
    addProject: { onSetupProvider: vi.fn() },
    goToPullRequests: vi.fn(),
    openSettings: vi.fn(),
    toggleRightPanel: vi.fn(),
    openConsole: vi.fn(),
    openNetwork: vi.fn(),
    appearanceMode: 'dark',
    setAppearanceMode: vi.fn(),
    ...overrides
  }
}

function asSubmenu(
  item: CommandPaletteActionItem | CommandPaletteSubmenuItem | undefined
): CommandPaletteSubmenuItem {
  if (item?.kind !== 'submenu') throw new Error(`Expected a submenu, got ${item?.kind}`)
  return item
}

function asAction(
  item: CommandPaletteActionItem | CommandPaletteSubmenuItem | undefined
): CommandPaletteActionItem {
  if (item?.kind !== 'action') throw new Error(`Expected an action, got ${item?.kind}`)
  return item
}

describe('buildRootActionItems', () => {
  it('lists the shell actions in order', () => {
    expect(buildRootActionItems(handlers()).map((item) => item.value)).toEqual([
      'action:add-project',
      'action:pull-requests',
      'action:settings',
      'action:toggle-right-panel',
      'action:open-console',
      'action:open-network',
      'action:appearance'
    ])
  })

  it('offers the design system only when a handler is provided', () => {
    const items = buildRootActionItems(handlers({ openDesignSystem: vi.fn() }))
    expect(items.at(-1)?.value).toBe('action:design-system')
  })

  it('shows the bound shortcut for keyboard-reachable actions', () => {
    const shortcuts = Object.fromEntries(
      buildRootActionItems(handlers()).map((item) => [item.value, item.shortcutCommand])
    )
    expect(shortcuts).toMatchObject({
      'action:settings': 'settings.open',
      'action:toggle-right-panel': 'rightPanel.toggle'
    })
  })

  it('runs the matching handler for each action', async () => {
    const h = handlers({ openDesignSystem: vi.fn() })
    const items = buildRootActionItems(h)
    const byValue = new Map(items.map((item) => [item.value, item]))

    await asAction(byValue.get('action:pull-requests')).run()
    await asAction(byValue.get('action:settings')).run()
    await asAction(byValue.get('action:toggle-right-panel')).run()
    await asAction(byValue.get('action:open-console')).run()
    await asAction(byValue.get('action:open-network')).run()
    await asAction(byValue.get('action:design-system')).run()

    expect(h.goToPullRequests).toHaveBeenCalledTimes(1)
    expect(h.openSettings).toHaveBeenCalledTimes(1)
    expect(h.toggleRightPanel).toHaveBeenCalledTimes(1)
    expect(h.openConsole).toHaveBeenCalledTimes(1)
    expect(h.openNetwork).toHaveBeenCalledTimes(1)
    expect(h.openDesignSystem).toHaveBeenCalledTimes(1)
  })

  it('opens the add-project sources as a submenu', () => {
    const addProject = asSubmenu(buildRootActionItems(handlers())[0])
    expect(addProject.title).toBe('Add project')
    expect(addProject.groups.map((group) => group.label)).toEqual(['Sources'])
    expect(addProject.searchTerms).toEqual(expect.arrayContaining(['folder', 'clone', 'GitHub']))
  })

  it('switches appearance from a submenu that marks the current mode', async () => {
    const h = handlers({ appearanceMode: 'light' })
    const appearance = asSubmenu(buildRootActionItems(h).at(-1))
    const items = appearance.groups.flatMap((group) => group.items)

    expect(items.map((item) => item.value)).toEqual([
      'appearance:system',
      'appearance:light',
      'appearance:dark'
    ])
    expect(items.map((item) => item.description ?? null)).toEqual([null, 'Current', null])

    await asAction(items[2]).run()
    expect(h.setAppearanceMode).toHaveBeenCalledWith('dark')
  })
})

describe('buildAddProjectSourceGroups', () => {
  it('lists New project, local folder and Git URL first, then providers that need setup', () => {
    const [sources] = buildAddProjectSourceGroups({ onSetupProvider: vi.fn() })
    expect(sources?.value).toBe('sources')
    expect(sources?.items.map((item) => item.title)).toEqual([
      'New project',
      'Local folder',
      'Git URL',
      'GitHub repository',
      'GitLab repository',
      'Bitbucket repository',
      'Azure DevOps repository',
      'Forgejo / Gitea repository'
    ])
    expect(ADD_PROJECT_PROVIDER_SOURCES.map((source) => source.id)).toEqual([
      'github',
      'gitlab',
      'bitbucket',
      'azure-devops',
      'forgejo'
    ])
  })

  it('keeps new, local and URL sources selectable and open in the palette', () => {
    const [sources] = buildAddProjectSourceGroups({ onSetupProvider: vi.fn() })
    const [created, local, url] = (sources?.items ?? []).map(asAction)
    expect(created?.disabled).toBeFalsy()
    expect(created?.keepOpen).toBe(true)
    expect(created?.description).toBe('Start a new Git repository from a name')
    expect(created?.searchTerms).toEqual(
      expect.arrayContaining(['new project', 'create', 'git init'])
    )
    expect(local?.disabled).toBeFalsy()
    expect(local?.keepOpen).toBe(true)
    expect(local?.description).toBe('Browse a folder on disk')
    expect(url?.disabled).toBeFalsy()
    expect(url?.keepOpen).toBe(true)
    expect(url?.description).toBe('Clone from a remote URL')
  })

  it('runs new, local and URL handlers when provided and does nothing otherwise', async () => {
    const onNewProject = vi.fn()
    const onLocalFolder = vi.fn()
    const onGitUrl = vi.fn()
    const [wired] = buildAddProjectSourceGroups({
      onSetupProvider: vi.fn(),
      onNewProject,
      onLocalFolder,
      onGitUrl
    })
    await asAction(wired?.items[0]).run()
    await asAction(wired?.items[1]).run()
    await asAction(wired?.items[2]).run()
    expect(onNewProject).toHaveBeenCalledTimes(1)
    expect(onLocalFolder).toHaveBeenCalledTimes(1)
    expect(onGitUrl).toHaveBeenCalledTimes(1)

    const [unwired] = buildAddProjectSourceGroups({ onSetupProvider: vi.fn() })
    await expect(asAction(unwired?.items[0]).run()).resolves.toBeUndefined()
  })

  it('disables provider rows behind a Setup Required button', () => {
    const [sources] = buildAddProjectSourceGroups({ onSetupProvider: vi.fn() })
    const providers = (sources?.items ?? []).slice(3)
    expect(providers).toHaveLength(5)
    for (const provider of providers) {
      expect(provider.disabled).toBe(true)
      expect(provider.value).toMatch(/:not-ready$/)
      expect(provider.searchTerms).toContain('setup required')
      expect(provider.titleTrailingContent).toBeTruthy()
    }
    expect(providers[0]?.description).toBe('Clone GitHub owner/repo')
    expect(providers[3]?.description).toBe('Clone Azure DevOps project/repository')
  })
})

describe('buildProjectItems', () => {
  function project(id: string, lastOpenedAt: string): Project {
    return {
      id,
      title: `Project ${id}`,
      workspaceRoot: `/repo/${id}`,
      createdAt: '2026-10-01T00:00:00.000Z',
      lastOpenedAt
    }
  }

  it('lists projects by most recently opened, searchable by title and path', () => {
    const items = buildProjectItems(
      [project('a', '2026-10-02T00:00:00.000Z'), project('b', '2026-10-03T00:00:00.000Z')],
      { onOpenProject: vi.fn() }
    )

    expect(items.map((item) => item.value)).toEqual(['project:b', 'project:a'])
    expect(items[0]).toMatchObject({
      title: 'Project b',
      description: '/repo/b',
      searchTerms: ['Project b', '/repo/b'],
      searchRecency: Date.parse('2026-10-03T00:00:00.000Z')
    })
  })

  it('marks the current project and opens a project when run', async () => {
    const onOpenProject = vi.fn()
    const items = buildProjectItems([project('a', '2026-10-02T00:00:00.000Z')], {
      onOpenProject,
      currentProjectId: 'a'
    })

    expect(items[0]?.titleTrailingContent).toBeTruthy()
    await items[0]?.run()
    expect(onOpenProject).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }))
  })

  it('keeps a short recent list for the root view', () => {
    expect(RECENT_PROJECT_LIMIT).toBe(5)
  })
})
