// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The items dbrowser's command palette offers: root actions and the
 * add-project "Sources" view. Kept apart from the palette component so the
 * view model can be tested without rendering.
 */
import {
  ArrowDownUpIcon,
  FolderGit2Icon,
  FolderIcon,
  FolderPlusIcon,
  GitBranchIcon,
  GitPullRequestArrowIcon,
  GithubIcon,
  GitlabIcon,
  LinkIcon,
  MonitorIcon,
  MoonIcon,
  PaletteIcon,
  PanelRightIcon,
  ScrollTextIcon,
  SettingsIcon,
  SunIcon,
  SunMoonIcon,
  type LucideIcon
} from 'lucide-react'

import type { Project } from '@shared/contracts'
import type { ThemePreferenceMode } from '@renderer/lib/themePalette'
import { Button } from './ui/button'
import { Tooltip, TooltipPopup, TooltipTrigger } from './ui/tooltip'
import {
  ADDON_ICON_CLASS,
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
  type CommandPaletteGroup,
  type CommandPaletteSubmenuItem
} from './CommandPalette.logic'

export type AddProjectProviderSourceId =
  'github' | 'gitlab' | 'bitbucket' | 'azure-devops' | 'forgejo'

export interface AddProjectProviderSource {
  readonly id: AddProjectProviderSourceId
  readonly label: string
  readonly pathHint: string
  readonly Icon: LucideIcon
}

/** Hosted providers shown in Sources. None is set up in this phase. */
export const ADD_PROJECT_PROVIDER_SOURCES: ReadonlyArray<AddProjectProviderSource> = [
  { id: 'github', label: 'GitHub', pathHint: 'owner/repo', Icon: GithubIcon },
  { id: 'gitlab', label: 'GitLab', pathHint: 'group/project', Icon: GitlabIcon },
  { id: 'bitbucket', label: 'Bitbucket', pathHint: 'workspace/repository', Icon: GitBranchIcon },
  {
    id: 'azure-devops',
    label: 'Azure DevOps',
    pathHint: 'project/repository',
    Icon: GitBranchIcon
  },
  { id: 'forgejo', label: 'Forgejo / Gitea', pathHint: 'owner/repo', Icon: GitBranchIcon }
]

export interface AddProjectSourceHandlers {
  /** Starts a new Git repository from a name. */
  readonly onNewProject?: () => void | Promise<void>
  /** Browses for a local folder (wired in by the projects task). */
  readonly onLocalFolder?: () => void | Promise<void>
  /** Starts the Git URL clone flow (wired in by the clone task). */
  readonly onGitUrl?: () => void | Promise<void>
  /** Opens where a provider gets configured. */
  readonly onSetupProvider: (source: AddProjectProviderSource) => void
}

const noop = async (): Promise<void> => {}

// A plain element factory rather than a component, so this module only
// exports builders (Fast Refresh boundary).
function setupRequiredButton(
  source: AddProjectProviderSource,
  onSetupProvider: AddProjectSourceHandlers['onSetupProvider']
): React.JSX.Element {
  return (
    <span className="ml-auto">
      <Tooltip>
        <TooltipTrigger
          render={
            <Button variant="warning-outline" size="micro" onClick={() => onSetupProvider(source)}>
              Setup Required
            </Button>
          }
        />
        <TooltipPopup align="end" side="left">
          {`${source.label} support is not set up yet.`}
        </TooltipPopup>
      </Tooltip>
    </span>
  )
}

export function buildAddProjectSourceGroups(
  handlers: AddProjectSourceHandlers
): CommandPaletteGroup[] {
  const items: CommandPaletteActionItem[] = [
    {
      kind: 'action',
      value: 'action:add-project:new',
      searchTerms: ['new project', 'create', 'empty', 'repository', 'git init'],
      title: 'New project',
      description: 'Start a new Git repository from a name',
      icon: <FolderGit2Icon className={ITEM_ICON_CLASS} />,
      keepOpen: true,
      run: async () => {
        await (handlers.onNewProject ?? noop)()
      }
    },
    {
      kind: 'action',
      value: 'action:add-project:local',
      searchTerms: ['local', 'folder', 'directory', 'browse'],
      title: 'Local folder',
      description: 'Browse a folder on disk',
      icon: <FolderPlusIcon className={ITEM_ICON_CLASS} />,
      keepOpen: true,
      run: async () => {
        await (handlers.onLocalFolder ?? noop)()
      }
    },
    {
      kind: 'action',
      value: 'action:add-project:url',
      searchTerms: ['clone', 'remote', 'repository', 'repo', 'git', 'Git URL'],
      title: 'Git URL',
      description: 'Clone from a remote URL',
      icon: <LinkIcon className={ITEM_ICON_CLASS} />,
      keepOpen: true,
      run: async () => {
        await (handlers.onGitUrl ?? noop)()
      }
    }
  ]

  for (const source of ADD_PROJECT_PROVIDER_SOURCES) {
    items.push({
      kind: 'action',
      value: `action:add-project:${source.id}:not-ready`,
      searchTerms: ['clone', 'remote', 'repository', 'repo', 'git', source.label, 'setup required'],
      title: `${source.label} repository`,
      description: `Clone ${source.label} ${source.pathHint}`,
      disabled: true,
      icon: <source.Icon className={ITEM_ICON_CLASS} />,
      titleTrailingContent: setupRequiredButton(source, handlers.onSetupProvider),
      run: noop
    })
  }

  return [{ value: 'sources', label: 'Sources', items }]
}

/** How many recently opened projects the root palette lists before searching. */
export const RECENT_PROJECT_LIMIT = 5

/** Project rows for quick switching, most recently opened first. */
export function buildProjectItems(
  projects: ReadonlyArray<Project>,
  handlers: {
    readonly onOpenProject: (project: Project) => void | Promise<void>
    readonly currentProjectId?: string | null
  }
): CommandPaletteActionItem[] {
  return projects
    .map((project) => ({ project, openedAt: Date.parse(project.lastOpenedAt) || 0 }))
    .toSorted((left, right) => right.openedAt - left.openedAt)
    .map(({ project, openedAt }) => ({
      kind: 'action',
      value: `project:${project.id}`,
      searchTerms: [project.title, project.workspaceRoot],
      title: project.title,
      description: project.workspaceRoot,
      searchRecency: openedAt,
      icon: <FolderIcon className={ITEM_ICON_CLASS} />,
      ...(handlers.currentProjectId === project.id
        ? {
            titleTrailingContent: (
              <span className="shrink-0 text-muted-foreground/70 text-xs">Current</span>
            )
          }
        : {}),
      run: async () => {
        await handlers.onOpenProject(project)
      }
    }))
}

const APPEARANCE_OPTIONS: ReadonlyArray<{
  readonly mode: ThemePreferenceMode
  readonly label: string
  readonly Icon: LucideIcon
}> = [
  { mode: 'system', label: 'System', Icon: MonitorIcon },
  { mode: 'light', label: 'Light', Icon: SunIcon },
  { mode: 'dark', label: 'Dark', Icon: MoonIcon }
]

export interface RootActionHandlers {
  readonly addProject: AddProjectSourceHandlers
  readonly goToPullRequests: () => void | Promise<void>
  readonly openSettings: () => void | Promise<void>
  readonly toggleRightPanel: () => void
  /** Opens the right panel's bottom panel on the Console tab. */
  readonly openConsole: () => void
  /** Opens the right panel's bottom panel on the Network tab. */
  readonly openNetwork: () => void
  readonly appearanceMode: ThemePreferenceMode
  readonly setAppearanceMode: (mode: ThemePreferenceMode) => void
  /** Present only in development builds. */
  readonly openDesignSystem?: () => void | Promise<void>
}

export function buildRootActionItems(
  handlers: RootActionHandlers
): Array<CommandPaletteActionItem | CommandPaletteSubmenuItem> {
  const items: Array<CommandPaletteActionItem | CommandPaletteSubmenuItem> = [
    {
      kind: 'submenu',
      value: 'action:add-project',
      searchTerms: [
        'Add project',
        'new',
        'local',
        'folder',
        'clone',
        'git',
        'url',
        ...ADD_PROJECT_PROVIDER_SOURCES.map((source) => source.label)
      ],
      title: 'Add project',
      icon: <FolderPlusIcon className={ITEM_ICON_CLASS} />,
      addonIcon: <FolderPlusIcon className={ADDON_ICON_CLASS} />,
      groups: buildAddProjectSourceGroups(handlers.addProject)
    },
    {
      kind: 'action',
      value: 'action:pull-requests',
      searchTerms: ['Go to Pull Requests', 'pr', 'review'],
      title: 'Go to Pull Requests',
      icon: <GitPullRequestArrowIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await handlers.goToPullRequests()
      }
    },
    {
      kind: 'action',
      value: 'action:settings',
      searchTerms: ['Open settings', 'preferences', 'licenses'],
      title: 'Open settings',
      icon: <SettingsIcon className={ITEM_ICON_CLASS} />,
      shortcutCommand: 'settings.open',
      run: async () => {
        await handlers.openSettings()
      }
    },
    {
      kind: 'action',
      value: 'action:toggle-right-panel',
      searchTerms: ['Toggle right panel', 'hide', 'show', 'panel'],
      title: 'Toggle right panel',
      icon: <PanelRightIcon className={ITEM_ICON_CLASS} />,
      shortcutCommand: 'rightPanel.toggle',
      run: async () => {
        handlers.toggleRightPanel()
      }
    },
    {
      kind: 'action',
      value: 'action:open-console',
      searchTerms: ['Show console', 'errors', 'warnings', 'logs', 'browser'],
      title: 'Show console',
      icon: <ScrollTextIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        handlers.openConsole()
      }
    },
    {
      kind: 'action',
      value: 'action:open-network',
      searchTerms: ['Show network', 'requests', 'fetch', 'xhr', 'browser'],
      title: 'Show network',
      icon: <ArrowDownUpIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        handlers.openNetwork()
      }
    },
    {
      kind: 'submenu',
      value: 'action:appearance',
      searchTerms: ['Switch appearance', 'theme', 'light', 'dark', 'system', 'mode'],
      title: 'Switch appearance',
      icon: <SunMoonIcon className={ITEM_ICON_CLASS} />,
      addonIcon: <SunMoonIcon className={ADDON_ICON_CLASS} />,
      groups: [
        {
          value: 'appearance',
          label: 'Appearance',
          items: APPEARANCE_OPTIONS.map(({ mode, label, Icon }): CommandPaletteActionItem => ({
            kind: 'action',
            value: `appearance:${mode}`,
            searchTerms: [label, 'appearance', 'theme'],
            title: label,
            ...(handlers.appearanceMode === mode ? { description: 'Current' } : {}),
            icon: <Icon className={ITEM_ICON_CLASS} />,
            run: async () => {
              handlers.setAppearanceMode(mode)
            }
          }))
        }
      ]
    }
  ]

  const openDesignSystem = handlers.openDesignSystem
  if (openDesignSystem) {
    items.push({
      kind: 'action',
      value: 'action:design-system',
      searchTerms: ['Open design system', 'components', 'ui', 'showcase'],
      title: 'Open design system',
      icon: <PaletteIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await openDesignSystem()
      }
    })
  }

  return items
}
