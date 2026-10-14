/**
 * Temporary design-system preview for visual verification of the ported ui
 * primitives and themes. The app shell (router, sidebar, command palette)
 * replaces this screen.
 */
import {
  ArrowDownIcon,
  ArrowUpIcon,
  FolderIcon,
  GitBranchIcon,
  LinkIcon,
  MonitorIcon,
  MoonIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  SunIcon
} from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'

import type { AppInfo } from '@shared/contracts'
import type { BuiltInThemeId } from '@shared/theme/themePalettes'
import { Badge } from '@renderer/components/ui/badge'
import { Button, type ButtonSize, type ButtonVariant } from '@renderer/components/ui/button'
import {
  Command,
  CommandCollection,
  CommandFooter,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
  CommandPanel
} from '@renderer/components/ui/command'
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger
} from '@renderer/components/ui/dialog'
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle
} from '@renderer/components/ui/empty'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@renderer/components/ui/input-group'
import { Kbd, KbdGroup } from '@renderer/components/ui/kbd'
import { Toggle, ToggleGroup } from '@renderer/components/ui/toggle-group'
import { useTheme } from '@renderer/hooks/useTheme'
import type { ThemePreferenceMode } from '@renderer/lib/themePalette'

const BUTTON_VARIANTS: ReadonlyArray<ButtonVariant> = [
  'default',
  'secondary',
  'outline',
  'ghost',
  'ghost-muted',
  'ghost-destructive',
  'destructive',
  'destructive-outline',
  'warning-outline',
  'glass',
  'link'
]

const BUTTON_SIZES: ReadonlyArray<ButtonSize> = ['micro', 'compact', 'xs', 'sm', 'default', 'lg']

type PaletteItem = {
  readonly value: string
  readonly label: string
  readonly description: string
  readonly icon: ReactNode
  readonly setupRequired?: boolean
}

type PaletteGroup = {
  readonly value: string
  readonly label: string
  readonly items: ReadonlyArray<PaletteItem>
}

const ITEM_ICON_CLASS = 'size-4 text-icon-muted'

const PALETTE_GROUPS: ReadonlyArray<PaletteGroup> = [
  {
    value: 'sources',
    label: 'Add project',
    items: [
      {
        value: 'local-folder',
        label: 'Local folder',
        description: 'Open a folder on this machine',
        icon: <FolderIcon className={ITEM_ICON_CLASS} />
      },
      {
        value: 'git-url',
        label: 'Git URL',
        description: 'Clone from a remote URL',
        icon: <LinkIcon className={ITEM_ICON_CLASS} />
      },
      {
        value: 'gitlab',
        label: 'GitLab repository',
        description: 'Clone a GitLab repository',
        icon: <GitBranchIcon className={ITEM_ICON_CLASS} />,
        setupRequired: true
      }
    ]
  }
]

function Section({ title, children }: { title: string; children: ReactNode }): React.JSX.Element {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-semibold text-muted-foreground text-xs uppercase tracking-wide">
        {title}
      </h2>
      {children}
    </section>
  )
}

function ThemeSwitcher(): React.JSX.Element {
  const { appearanceMode, setAppearanceMode, theme, setTheme, themes } = useTheme()

  return (
    <div className="flex flex-wrap items-center gap-3">
      <ToggleGroup
        aria-label="Appearance"
        value={[appearanceMode]}
        onValueChange={(next) => {
          const [mode] = next as ThemePreferenceMode[]
          if (mode) setAppearanceMode(mode)
        }}
      >
        <Toggle value="system" aria-label="System">
          <MonitorIcon /> System
        </Toggle>
        <Toggle value="light" aria-label="Light">
          <SunIcon /> Light
        </Toggle>
        <Toggle value="dark" aria-label="Dark">
          <MoonIcon /> Dark
        </Toggle>
      </ToggleGroup>
      <ToggleGroup
        aria-label="Theme"
        value={[theme]}
        onValueChange={(next) => {
          const [id] = next as BuiltInThemeId[]
          if (id) setTheme(id)
        }}
      >
        {themes.map((definition) => (
          <Toggle key={definition.id} value={definition.id}>
            {definition.label}
          </Toggle>
        ))}
      </ToggleGroup>
    </div>
  )
}

function PalettePreview(): React.JSX.Element {
  return (
    <div className="dialog-glass flex max-w-xl flex-col rounded-2xl border text-foreground">
      <Command
        items={PALETTE_GROUPS as PaletteGroup[]}
        itemToStringValue={(item) => (item as PaletteItem).label}
      >
        <CommandInput placeholder="Search sources..." autoFocus={false} />
        <CommandPanel className="max-h-[min(28rem,70vh)]">
          <CommandList>
            {(group: PaletteGroup) => (
              <CommandGroup items={group.items as PaletteItem[]} key={group.value}>
                <CommandGroupLabel>{group.label}</CommandGroupLabel>
                <CommandCollection>
                  {(item: PaletteItem) => (
                    <CommandItem
                      key={item.value}
                      value={item}
                      className={item.setupRequired ? 'opacity-64' : undefined}
                    >
                      {item.icon}
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-foreground text-sm">{item.label}</span>
                        <span className="text-muted-foreground/70 text-xs">{item.description}</span>
                      </span>
                      {item.setupRequired ? (
                        <Button variant="warning-outline" size="micro" className="ml-auto">
                          Setup Required
                        </Button>
                      ) : null}
                    </CommandItem>
                  )}
                </CommandCollection>
              </CommandGroup>
            )}
          </CommandList>
        </CommandPanel>
        <CommandFooter className="max-sm:flex-col max-sm:items-start">
          <div className="flex items-center gap-3">
            <KbdGroup>
              <Kbd>
                <ArrowUpIcon />
              </Kbd>
              <Kbd>
                <ArrowDownIcon />
              </Kbd>
              <span>Navigate</span>
            </KbdGroup>
            <KbdGroup>
              <Kbd>Enter</Kbd>
              <span>Select</span>
            </KbdGroup>
            <KbdGroup>
              <Kbd>Backspace</Kbd>
              <span>Back</span>
            </KbdGroup>
            <KbdGroup>
              <Kbd>Esc</Kbd>
              <span>Close</span>
            </KbdGroup>
          </div>
        </CommandFooter>
      </Command>
    </div>
  )
}

function useAppInfo(): AppInfo | null {
  const [info, setInfo] = useState<AppInfo | null>(null)
  useEffect(() => {
    const bridge = (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
    if (!bridge) return
    let cancelled = false
    bridge.getAppInfo().then(
      (next) => {
        if (!cancelled) setInfo(next)
      },
      (cause: unknown) => console.error('Failed to read app info.', cause)
    )
    return () => {
      cancelled = true
    }
  }, [])
  return info
}

function App(): React.JSX.Element {
  const appInfo = useAppInfo()

  return (
    <div className="h-full overflow-y-auto">
      <main className="mx-auto flex max-w-4xl flex-col gap-8 p-8">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h1 className="font-semibold text-2xl">Design system</h1>
            <p className="text-muted-foreground text-sm">
              {appInfo
                ? `${appInfo.name} ${appInfo.version} · Electron ${appInfo.electronVersion} · ${appInfo.platform}`
                : 'Preview of the ported ui primitives.'}
            </p>
          </div>
          <ThemeSwitcher />
        </header>

        <Section title="Buttons">
          <div className="flex flex-wrap items-center gap-2">
            {BUTTON_VARIANTS.map((variant) => (
              <Button key={variant} variant={variant}>
                {variant}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {BUTTON_SIZES.map((size) => (
              <Button key={size} variant="outline" size={size}>
                <PlusIcon /> {size}
              </Button>
            ))}
            <Button variant="outline" size="icon" aria-label="Refresh">
              <RefreshCwIcon />
            </Button>
            <Button variant="warning-outline" size="micro">
              Setup Required
            </Button>
          </div>
        </Section>

        <Section title="Input group">
          <InputGroup className="max-w-md">
            <InputGroupAddon>
              <SearchIcon />
            </InputGroupAddon>
            <InputGroupInput type="search" placeholder="Search pull requests, or label:bug" />
          </InputGroup>
        </Section>

        <Section title="Badges and keys">
          <div className="flex flex-wrap items-center gap-2">
            <Badge>default</Badge>
            <Badge variant="secondary">secondary</Badge>
            <Badge variant="outline">outline</Badge>
            <Badge variant="success">success</Badge>
            <Badge variant="info">info</Badge>
            <Badge variant="warning">warning</Badge>
            <Badge variant="error">error</Badge>
            <KbdGroup>
              <Kbd>⌘</Kbd>
              <Kbd>K</Kbd>
            </KbdGroup>
            <Kbd>Esc</Kbd>
          </div>
        </Section>

        <Section title="Dialog">
          <Dialog>
            <DialogTrigger render={<Button variant="outline" className="w-fit" />}>
              Open dialog
            </DialogTrigger>
            <DialogPopup>
              <DialogHeader>
                <DialogTitle>Remove project?</DialogTitle>
                <DialogDescription>
                  The folder stays on disk; only the sidebar entry is removed.
                </DialogDescription>
              </DialogHeader>
              <DialogPanel>
                <p className="text-sm">Dialog panels hold the scrollable body content.</p>
              </DialogPanel>
              <DialogFooter>
                <DialogClose render={<Button variant="ghost" />}>Cancel</DialogClose>
                <DialogClose render={<Button variant="destructive" />}>Remove</DialogClose>
              </DialogFooter>
            </DialogPopup>
          </Dialog>
        </Section>

        <Section title="Command palette">
          <PalettePreview />
        </Section>

        <Section title="Empty state">
          <Empty className="rounded-2xl border">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <GitBranchIcon />
              </EmptyMedia>
              <EmptyTitle>No pull requests</EmptyTitle>
              <EmptyDescription>
                Open pull requests for your projects show up here.
              </EmptyDescription>
            </EmptyHeader>
            <Button size="sm" variant="outline">
              <RefreshCwIcon /> Check again
            </Button>
          </Empty>
        </Section>
      </main>
    </div>
  )
}

export default App
