// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The empty browser's "Local servers" group: the loopback servers serving a
 * page (see `useProjectLocalServers`), one card each; selecting one opens it
 * in the project's browser.
 *
 * Upstream: the local servers group of t3code's `PreviewEmptyState` and its
 * `PreviewLocalServerCard`
 * (`apps/web/src/components/preview/PreviewEmptyState.tsx`,
 * `PreviewLocalServerCard.tsx`), with a globe for the favicon.
 */
import { GlobeIcon, RadioTowerIcon } from 'lucide-react'

import type { DiscoveredLocalServer } from '@shared/contracts/localServers'
import { DiscoveryList, DiscoveryListRow } from '@renderer/components/ui/discovery-list'
import { describeLocalServer } from '@renderer/localServersStore.logic'

export function LocalServerList({
  servers,
  onOpen
}: {
  servers: readonly DiscoveredLocalServer[]
  /** Receives the server's URL. */
  onOpen: (url: string) => void
}): React.JSX.Element | null {
  if (servers.length === 0) return null
  return (
    <section className="flex w-full max-w-md flex-col gap-3 text-left">
      <div className="flex items-center gap-2 text-muted-foreground text-sm">
        <RadioTowerIcon className="size-4 shrink-0" />
        <h2 className="font-medium">Local servers</h2>
      </div>
      <DiscoveryList>
        {servers.map((server) => {
          const { title, description } = describeLocalServer(server)
          return (
            <DiscoveryListRow
              key={`${server.host}:${server.port}`}
              onClick={() => onOpen(server.url)}
              icon={<GlobeIcon className="size-4 shrink-0 text-muted-foreground" />}
              title={title}
              description={description}
            />
          )
        })}
      </DiscoveryList>
      <p className="px-1 text-muted-foreground text-xs">
        Select a live local server to open it in this browser.
      </p>
    </section>
  )
}
