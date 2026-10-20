/**
 * The license notices for code dbrowser adapts from other projects. Every
 * notice in the repository's LICENSES folder is bundled at build time, the
 * same folder packaged builds ship next to the app.
 */
import { ChevronRightIcon } from 'lucide-react'

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '../ui/collapsible'
import { SettingsGroup } from './SettingsGroup'

const LICENSE_FILES = import.meta.glob<string>('../../../../../LICENSES/*.txt', {
  query: '?raw',
  import: 'default',
  eager: true
})

interface LicenseNotice {
  readonly name: string
  readonly text: string
}

const LICENSE_NOTICES: ReadonlyArray<LicenseNotice> = Object.entries(LICENSE_FILES)
  .map(([path, text]) => ({
    name: (path.split('/').at(-1) ?? path).replace(/\.txt$/, ''),
    text
  }))
  .sort((left, right) => left.name.localeCompare(right.name))

export function OpenSourceLicenses(): React.JSX.Element {
  return (
    <SettingsGroup>
      {LICENSE_NOTICES.map((notice) => (
        <Collapsible key={notice.name}>
          <CollapsibleTrigger className="group flex min-h-10 w-full cursor-pointer items-center gap-2.5 px-4 text-left text-sm hover:bg-muted/35">
            <ChevronRightIcon
              aria-hidden
              className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-200 group-data-panel-open:rotate-90"
            />
            <span className="truncate font-medium text-foreground">{notice.name}</span>
          </CollapsibleTrigger>
          <CollapsiblePanel>
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap px-4 pb-4 font-mono text-xs text-muted-foreground">
              {notice.text}
            </pre>
          </CollapsiblePanel>
        </Collapsible>
      ))}
    </SettingsGroup>
  )
}
