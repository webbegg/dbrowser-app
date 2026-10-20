// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
// Only the unvirtualized list is ported: the virtualized variant needs a list
// virtualizer that is not installed, and dbrowser's palette lists are short.
// dbrowser change: plain-text titles render their fuzzy-matched characters
// emphasized (`HighlightedText`).
import { ChevronRightIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { shortcutLabelForCommand, type ResolvedKeybindingsConfig } from '@shared/keybindings'
import {
  type CommandPaletteActionItem,
  type CommandPaletteGroup,
  type CommandPaletteSubmenuItem
} from './CommandPalette.logic'
import { HighlightedText } from './HighlightedText'
import {
  CommandCollection,
  CommandGroup,
  CommandGroupLabel,
  CommandItem,
  CommandList,
  CommandShortcut
} from './ui/command'

interface CommandPaletteResultsProps {
  emptyStateMessage?: string
  groups: ReadonlyArray<CommandPaletteGroup>
  highlightedItemValue?: string | null
  isActionsOnly: boolean
  keybindings: ResolvedKeybindingsConfig
  onExecuteItem: (item: CommandPaletteActionItem | CommandPaletteSubmenuItem) => void
}

function renderItemTitle(item: CommandPaletteActionItem | CommandPaletteSubmenuItem): ReactNode {
  return typeof item.title === 'string' ? (
    <HighlightedText text={item.title} positions={item.titleMatchPositions} />
  ) : (
    item.title
  )
}

function CommandPaletteEmptyState(props: { emptyStateMessage?: string; isActionsOnly: boolean }) {
  return (
    <div className="py-10 text-center text-sm text-muted-foreground">
      {props.emptyStateMessage ??
        (props.isActionsOnly ? 'No matching actions.' : 'No matching commands or projects.')}
    </div>
  )
}

export function CommandPaletteResults(props: CommandPaletteResultsProps) {
  if (props.groups.length === 0) {
    return <CommandPaletteEmptyState {...props} />
  }

  return (
    <CommandList>
      {props.groups.map((group) => (
        <CommandGroup items={group.items} key={group.value}>
          {group.label ? <CommandGroupLabel>{group.label}</CommandGroupLabel> : null}
          <CommandCollection>
            {(item: CommandPaletteActionItem | CommandPaletteSubmenuItem) =>
              item.disabled ? (
                <DisabledCommandPaletteResultRow item={item} key={item.value} />
              ) : (
                <CommandPaletteResultRow
                  item={item}
                  key={item.value}
                  keybindings={props.keybindings}
                  isActive={props.highlightedItemValue === item.value}
                  onExecuteItem={props.onExecuteItem}
                />
              )
            }
          </CommandCollection>
        </CommandGroup>
      ))}
    </CommandList>
  )
}

function DisabledCommandPaletteResultRow(props: {
  item: CommandPaletteActionItem | CommandPaletteSubmenuItem
}) {
  return (
    <div className="flex min-h-8 select-none items-center gap-2 rounded-sm px-2 py-1.5 text-base opacity-64 sm:min-h-7 sm:text-sm">
      {props.item.icon}
      {props.item.description ? (
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-1.5 text-sm text-foreground">
            {props.item.titleLeadingContent}
            <span className="truncate">{renderItemTitle(props.item)}</span>
          </span>
          <span className="min-w-0 text-muted-foreground/70 text-xs">{props.item.description}</span>
        </span>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-foreground">
          {props.item.titleLeadingContent}
          <span className="truncate">{renderItemTitle(props.item)}</span>
        </span>
      )}
      {props.item.titleTrailingContent}
    </div>
  )
}

function CommandPaletteResultRow(props: {
  index?: number
  item: CommandPaletteActionItem | CommandPaletteSubmenuItem
  isActive: boolean
  keybindings: ResolvedKeybindingsConfig
  onExecuteItem: (item: CommandPaletteActionItem | CommandPaletteSubmenuItem) => void
}) {
  const shortcutLabel = props.item.shortcutCommand
    ? shortcutLabelForCommand(props.keybindings, props.item.shortcutCommand)
    : null

  return (
    <CommandItem
      {...(props.index === undefined ? {} : { index: props.index })}
      value={props.item.value}
      active={props.isActive}
      onMouseDown={(event) => {
        event.preventDefault()
      }}
      onClick={() => {
        props.onExecuteItem(props.item)
      }}
    >
      {props.item.icon}
      {props.item.description ? (
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-1.5 text-sm text-foreground">
            {props.item.titleLeadingContent}
            <span className="truncate">{renderItemTitle(props.item)}</span>
          </span>
          <span className="min-w-0 text-muted-foreground/70 text-xs">{props.item.description}</span>
        </span>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-sm text-foreground">
          {props.item.titleLeadingContent}
          <span className="truncate">{renderItemTitle(props.item)}</span>
        </span>
      )}
      {props.item.titleTrailingContent}
      {props.item.timestamp ? (
        <span className="min-w-12 shrink-0 text-right text-xs tabular-nums text-muted-foreground/70">
          {props.item.timestamp}
        </span>
      ) : null}
      {shortcutLabel ? <CommandShortcut>{shortcutLabel}</CommandShortcut> : null}
      {props.item.kind === 'submenu' ? (
        <ChevronRightIcon className="-me-0.5 ms-auto size-4 shrink-0 text-muted-foreground/70" />
      ) : null}
    </CommandItem>
  )
}
