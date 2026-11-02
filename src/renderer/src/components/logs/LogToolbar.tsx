/**
 * The bar above a log tab's list (the Console, and the Network tab): a
 * search field, the tab's own filter controls, and a clear button that only
 * hides what the tab showed so far.
 */
import { BanIcon, SearchIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { Button } from '@renderer/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@renderer/components/ui/input-group'

export function LogToolbar({
  query,
  onQueryChange,
  searchLabel,
  filters,
  clearLabel,
  onClear,
  clearDisabled = false
}: {
  query: string
  onQueryChange: (query: string) => void
  /** The search field's accessible name, e.g. "Search the console". */
  searchLabel: string
  /** The tab's filter controls, between the search and the clear button. */
  filters?: ReactNode
  /** The clear button's accessible name, e.g. "Clear console". */
  clearLabel: string
  onClear: () => void
  clearDisabled?: boolean
}): React.JSX.Element {
  return (
    <div
      className="flex h-9 shrink-0 items-center gap-1.5 border-border border-b px-2"
      data-log-toolbar
    >
      <InputGroup className="h-7 min-w-0 flex-1 text-xs">
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          type="search"
          aria-label={searchLabel}
          placeholder="Filter"
          value={query}
          onChange={(event) => onQueryChange(event.currentTarget.value)}
        />
      </InputGroup>
      {filters}
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={clearLabel}
        title={clearLabel}
        disabled={clearDisabled}
        onClick={onClear}
      >
        <BanIcon />
      </Button>
    </div>
  )
}
