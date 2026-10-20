// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The list's search input and its Filters menu: State, Involvement, Author,
 * Labels, Draft, Review, Checks, Host (only with more than one host) and
 * Project. The upstream Server group is left out: dbrowser reads from one
 * main process.
 */
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleSlashIcon,
  CircleXIcon,
  EyeOffIcon,
  FolderGit2Icon,
  LayersIcon,
  ListFilterIcon,
  SearchIcon,
  TagIcon,
  UserRoundIcon
} from 'lucide-react'
import { type ElementType, useState } from 'react'

import type {
  PullRequestInvolvement,
  PullRequestListFilters,
  PullRequestListState
} from '@shared/contracts/pullRequest'
import { Button } from '../ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '../ui/input-group'
import {
  Menu,
  MenuCheckboxItem,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger
} from '../ui/menu'
import { Spinner } from '../ui/spinner'
import { Tooltip, TooltipPopup, TooltipTrigger } from '../ui/tooltip'
import {
  pullRequestLabelColor,
  type PullRequestAuthorFacet,
  type PullRequestLabelFacet
} from './pullRequestList.logic'
import { PullRequestGlyph } from './pullRequestIcons'
import { PullRequestActorAvatar } from './pullRequestPresentation'

export interface PullRequestFilterOption<Value extends string> {
  readonly value: Value
  readonly label: string
  readonly Icon: ElementType<{ className?: string }>
  /** Why it cannot be chosen, carried onto the item as a tooltip. */
  readonly unavailable?: string | undefined
}

export function PullRequestFilterOptionIcon<Value extends string>({
  option
}: {
  option: PullRequestFilterOption<Value>
}) {
  return <option.Icon aria-hidden className="size-3.5" />
}

export function PullRequestSearchInput({
  value,
  busy,
  onChange
}: {
  value: string
  /** A search is on its way to the host, said where the typing is rather than over the list. */
  busy?: boolean
  onChange: (value: string) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <InputGroup className="min-w-0 flex-1 **:[input]:h-9 sm:**:[input]:h-8">
      <InputGroupAddon>
        {busy ? <Spinner aria-hidden /> : <SearchIcon aria-hidden />}
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        value={draft ?? value}
        onFocus={() => setDraft(value)}
        onBlur={() => setDraft(null)}
        onChange={(event) => {
          setDraft(event.currentTarget.value)
          onChange(event.currentTarget.value)
        }}
        placeholder="Search pull requests, or label:bug"
        aria-label="Search pull requests"
      />
    </InputGroup>
  )
}

const ALL_PROJECTS_VALUE = 'all'
/** MenuRadioGroup wants a string, so "every host" wears the one value no host can be. */
const ALL_HOSTS_VALUE = ''
/** The unset value of each narrowing group. */
const UNFILTERED_VALUE = 'all'

const DRAFT_OPTIONS = [
  { value: UNFILTERED_VALUE, label: 'All', Icon: LayersIcon },
  { value: 'only', label: 'Drafts only', Icon: PullRequestGlyph.draft },
  { value: 'hide', label: 'Hide drafts', Icon: EyeOffIcon }
] as const satisfies ReadonlyArray<PullRequestFilterOption<string>>

const REVIEW_OPTIONS = [
  { value: UNFILTERED_VALUE, label: 'All', Icon: LayersIcon },
  { value: 'approved', label: 'Approved', Icon: CircleCheckIcon },
  { value: 'changes-requested', label: 'Changes requested', Icon: CircleXIcon },
  { value: 'review-required', label: 'Review required', Icon: CircleDashedIcon },
  { value: 'none', label: 'No reviews', Icon: CircleSlashIcon }
] as const satisfies ReadonlyArray<PullRequestFilterOption<string>>

const CHECKS_OPTIONS = [
  { value: UNFILTERED_VALUE, label: 'All', Icon: LayersIcon },
  { value: 'passing', label: 'Passing', Icon: CircleCheckIcon },
  { value: 'failing', label: 'Failing', Icon: CircleXIcon }
] as const satisfies ReadonlyArray<PullRequestFilterOption<string>>

function PullRequestFilterRadioGroup<Value extends string>({
  label,
  value,
  options,
  onChange
}: {
  label: string
  value: Value
  options: ReadonlyArray<PullRequestFilterOption<Value>>
  onChange: (value: Value) => void
}) {
  return (
    <MenuRadioGroup
      value={value}
      onValueChange={(next) => {
        if (next !== value) onChange(next as Value)
      }}
    >
      <MenuGroupLabel>{label}</MenuGroupLabel>
      {options.map((option) => {
        const item = (
          <MenuRadioItem
            key={option.value}
            value={option.value}
            className={option.unavailable ? 'data-disabled:pointer-events-auto' : undefined}
            disabled={option.unavailable !== undefined}
          >
            <span className="flex min-w-0 items-center gap-2">
              <PullRequestFilterOptionIcon option={option} />
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {option.unavailable ? <span className="shrink-0">· Unavailable</span> : null}
              <MenuRadioItemIndicator />
            </span>
          </MenuRadioItem>
        )
        if (!option.unavailable) return item
        return (
          <Tooltip key={option.value}>
            <TooltipTrigger render={item} />
            <TooltipPopup side="top">{option.unavailable}</TooltipPopup>
          </Tooltip>
        )
      })}
    </MenuRadioGroup>
  )
}

function PullRequestFilterRadioSubmenu<Value extends string>({
  label,
  value,
  options,
  onChange
}: {
  label: string
  value: Value
  options: ReadonlyArray<PullRequestFilterOption<Value>>
  onChange: (value: Value) => void
}) {
  const current = options.find((option) => option.value === value) ?? options[0]
  if (!current) return null
  return (
    <MenuSub>
      <MenuSubTrigger>
        <PullRequestFilterOptionIcon option={current} />
        <span className="flex-1">{label}</span>
        <span className="min-w-0 max-w-32 truncate text-xs text-muted-foreground">
          {current.label}
        </span>
      </MenuSubTrigger>
      <MenuSubPopup>
        <PullRequestFilterRadioGroup
          label={label}
          value={value}
          options={options}
          onChange={onChange}
        />
      </MenuSubPopup>
    </MenuSub>
  )
}

function PullRequestAuthorFilter({
  value,
  options,
  onChange
}: {
  value: string | undefined
  options: ReadonlyArray<PullRequestAuthorFacet>
  onChange: (author: string | undefined) => void
}) {
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const login = value?.toLowerCase() ?? ''
  const selected = options.find((option) => option.actor.login.toLowerCase() === login)
  const visible = [
    ...(selected ? [selected] : []),
    ...options.filter(
      (option) =>
        option !== selected &&
        (needle.length === 0 ||
          option.actor.login.toLowerCase().includes(needle) ||
          option.actor.name?.toLowerCase().includes(needle))
    )
  ].slice(0, 10)
  const select = (next: string): void => {
    if (next.toLowerCase() !== login) onChange(next || undefined)
  }
  return (
    <MenuSub>
      <MenuSubTrigger>
        <UserRoundIcon aria-hidden className="size-3.5" />
        <span className="flex-1">Author</span>
        <span className="min-w-0 max-w-32 truncate text-xs text-muted-foreground">
          {value ?? 'Anyone'}
        </span>
      </MenuSubTrigger>
      <MenuSubPopup>
        <div className="p-1 pb-2">
          <InputGroup>
            <InputGroupAddon>
              <SearchIcon aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              autoFocus
              size="compact"
              value={query}
              onChange={(event) => setQuery(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowDown' && event.key !== 'Escape') event.stopPropagation()
              }}
              placeholder="Search authors"
              aria-label="Search authors"
            />
          </InputGroup>
        </div>
        <MenuRadioGroup value={selected?.actor.login ?? value ?? ''} onValueChange={select}>
          <MenuRadioItem value="">
            <span className="flex min-w-0 items-center gap-2">
              <LayersIcon aria-hidden className="size-3.5" />
              Anyone
            </span>
          </MenuRadioItem>
          {visible.map((option) => (
            <MenuRadioItem key={option.actor.login.toLowerCase()} value={option.actor.login}>
              <span className="flex min-w-0 items-center gap-2">
                <PullRequestActorAvatar actor={option.actor} />
                <span className="min-w-0 flex-1 truncate">{option.actor.login}</span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {option.mergedCount} merges loaded
                </span>
              </span>
            </MenuRadioItem>
          ))}
          {visible.length === 0 ? <MenuItem disabled>No authors found</MenuItem> : null}
        </MenuRadioGroup>
      </MenuSubPopup>
    </MenuSub>
  )
}

function PullRequestLabelFilter({
  value,
  options,
  onChange
}: {
  value: ReadonlyArray<string>
  options: ReadonlyArray<PullRequestLabelFacet>
  onChange: (labels: ReadonlyArray<string>) => void
}) {
  const selected = new Set(value.map((name) => name.toLowerCase()))
  const visible = [
    ...value
      .filter((name) => !options.some((option) => option.name.toLowerCase() === name.toLowerCase()))
      .map((name) => ({ name, color: null, count: 0 })),
    ...options
  ]
  return (
    <MenuSub>
      <MenuSubTrigger>
        <TagIcon aria-hidden className="size-3.5" />
        <span className="flex-1">Labels</span>
        <span className="text-xs text-muted-foreground">
          {value.length === 0 ? 'Any' : `${value.length} selected`}
        </span>
      </MenuSubTrigger>
      <MenuSubPopup>
        {visible.length === 0 ? (
          <MenuItem disabled>No labels in this view</MenuItem>
        ) : (
          visible.map((option) => {
            const key = option.name.toLowerCase()
            const checked = selected.has(key)
            const dot = pullRequestLabelColor(option.color)
            return (
              <MenuCheckboxItem
                key={key}
                checked={checked}
                onCheckedChange={(next) =>
                  onChange(
                    next
                      ? [...value, option.name]
                      : value.filter((name) => name.toLowerCase() !== option.name.toLowerCase())
                  )
                }
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden
                    className="size-2.5 shrink-0 rounded-full bg-muted-foreground"
                    {...(dot ? { style: { backgroundColor: dot } } : {})}
                  />
                  <span className="min-w-0 flex-1 truncate">{option.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {option.count}
                  </span>
                </span>
              </MenuCheckboxItem>
            )
          })
        )}
      </MenuSubPopup>
    </MenuSub>
  )
}

export function PullRequestFiltersMenu({
  state,
  stateOptions,
  onState,
  involvement,
  involvementOptions,
  onInvolvement,
  filters,
  onFilters,
  authorOptions = [],
  labelOptions = [],
  host,
  hostOptions,
  onHost,
  projects,
  projectId,
  unavailable,
  onProject
}: {
  state: PullRequestListState
  stateOptions: ReadonlyArray<PullRequestFilterOption<PullRequestListState>>
  onState: (state: PullRequestListState) => void
  involvement: PullRequestInvolvement
  involvementOptions: ReadonlyArray<PullRequestFilterOption<PullRequestInvolvement>>
  onInvolvement: (involvement: PullRequestInvolvement) => void
  /** The narrowings beyond state and involvement; an absent field is that group unfiltered. */
  filters: PullRequestListFilters
  onFilters: (filters: PullRequestListFilters) => void
  authorOptions?: ReadonlyArray<PullRequestAuthorFacet>
  labelOptions?: ReadonlyArray<PullRequestLabelFacet>
  host: string | undefined
  /** Includes the "all hosts" entry; with one real host the group stays out of the menu. */
  hostOptions: ReadonlyArray<PullRequestFilterOption<string>>
  onHost: (host: string | undefined) => void
  projects: ReadonlyArray<{ readonly id: string; readonly title: string }>
  projectId: string | undefined
  /** Projects whose repository could not be read this time round, by project id. */
  unavailable: ReadonlyMap<string, string>
  onProject: (projectId: string | undefined) => void
}) {
  const selectedLabels = (filters.labels ?? []).flatMap((group) => group)
  const filterCount = [
    state !== 'open',
    involvement !== 'all',
    host,
    projectId,
    filters.draft,
    filters.review,
    filters.checks,
    filters.author,
    ...selectedLabels
  ].filter(Boolean).length
  const updateFilters = (next: Partial<PullRequestListFilters>): void =>
    onFilters(
      Object.fromEntries(
        Object.entries({ ...filters, ...next }).filter(([, value]) => value !== undefined)
      ) as PullRequestListFilters
    )
  const updateFilter = (key: keyof PullRequestListFilters, value: string): void =>
    updateFilters({
      [key]: value === UNFILTERED_VALUE ? undefined : value
    } as Partial<PullRequestListFilters>)
  const projectOptions: ReadonlyArray<PullRequestFilterOption<string>> = [
    { value: ALL_PROJECTS_VALUE, label: 'All projects', Icon: LayersIcon },
    ...projects
      .toSorted(
        (left, right) => Number(unavailable.has(left.id)) - Number(unavailable.has(right.id))
      )
      .map((project) => ({
        value: project.id,
        label: project.title,
        Icon: FolderGit2Icon,
        ...(unavailable.has(project.id) ? { unavailable: unavailable.get(project.id) } : {})
      }))
  ]
  return (
    <Menu>
      <MenuTrigger render={<Button variant="outline" />}>
        <ListFilterIcon className="size-4" />
        <span>Filters</span>
        {filterCount > 0 ? (
          <span className="rounded-full bg-muted px-1.5 text-xs text-muted-foreground tabular-nums">
            {filterCount}
          </span>
        ) : null}
      </MenuTrigger>
      <MenuPopup align="end" side="bottom">
        <PullRequestFilterRadioSubmenu
          label="State"
          value={state}
          options={stateOptions}
          onChange={onState}
        />
        <PullRequestFilterRadioSubmenu
          label="Involvement"
          value={involvement}
          options={involvementOptions}
          onChange={onInvolvement}
        />
        <MenuSeparator />
        <PullRequestAuthorFilter
          value={filters.author}
          options={authorOptions}
          onChange={(author) => updateFilters({ author })}
        />
        <PullRequestLabelFilter
          value={selectedLabels}
          options={labelOptions}
          onChange={(labels) =>
            updateFilters({
              labels: labels.length === 0 ? undefined : labels.slice(0, 10).map((label) => [label])
            })
          }
        />
        <PullRequestFilterRadioSubmenu
          label="Draft"
          value={filters.draft ?? UNFILTERED_VALUE}
          options={DRAFT_OPTIONS}
          onChange={(draft) => updateFilter('draft', draft)}
        />
        <PullRequestFilterRadioSubmenu
          label="Review"
          value={filters.review ?? UNFILTERED_VALUE}
          options={REVIEW_OPTIONS}
          onChange={(review) => updateFilter('review', review)}
        />
        <PullRequestFilterRadioSubmenu
          label="Checks"
          value={filters.checks ?? UNFILTERED_VALUE}
          options={CHECKS_OPTIONS}
          onChange={(checks) => updateFilter('checks', checks)}
        />
        {hostOptions.length > 2 ? (
          <>
            <MenuSeparator />
            <PullRequestFilterRadioSubmenu
              label="Host"
              value={host ?? ALL_HOSTS_VALUE}
              options={hostOptions}
              onChange={(next) => onHost(next === ALL_HOSTS_VALUE ? undefined : next)}
            />
          </>
        ) : null}
        <MenuSeparator />
        <PullRequestFilterRadioSubmenu
          label="Project"
          value={projectId ?? ALL_PROJECTS_VALUE}
          options={projectOptions}
          onChange={(next) => onProject(next === ALL_PROJECTS_VALUE ? undefined : next)}
        />
      </MenuPopup>
    </Menu>
  )
}
