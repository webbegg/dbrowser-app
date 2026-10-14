import { createFileRoute } from '@tanstack/react-router'
import type { ReactNode } from 'react'

import { WorkspacePage } from '@renderer/components/WorkspacePage'
import { AgentsSettings } from '@renderer/components/settings/AgentsSettings'
import { AppearanceSettings } from '@renderer/components/settings/AppearanceSettings'
import { OpenSourceLicenses } from '@renderer/components/settings/OpenSourceLicenses'

export const Route = createFileRoute('/settings')({
  component: SettingsRoute
})

function SettingsSection({
  id,
  title,
  description,
  children
}: {
  id: string
  title: string
  description?: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="space-y-2.5">
      <div className="flex flex-col gap-0.5 px-1">
        <h2 id={`${id}-title`} className="text-sm font-semibold text-foreground">
          {title}
        </h2>
        {description ? <p className="text-xs text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </section>
  )
}

function SettingsRoute(): React.JSX.Element {
  return (
    <WorkspacePage title="Settings">
      <SettingsSection id="appearance" title="Appearance">
        <AppearanceSettings />
      </SettingsSection>
      <SettingsSection
        id="agents"
        title="Agents"
        description="Coding agents dbrowser can work with."
      >
        <AgentsSettings />
      </SettingsSection>
      <SettingsSection
        id="open-source-licenses"
        title="Open source licenses"
        description="dbrowser includes code adapted from these projects under their licenses."
      >
        <OpenSourceLicenses />
      </SettingsSection>
    </WorkspacePage>
  )
}
