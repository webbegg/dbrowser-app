import { createFileRoute } from '@tanstack/react-router'
import { useEffect, type ReactNode } from 'react'

import { WorkspacePage } from '@renderer/components/WorkspacePage'
import { AgentToolsSettings } from '@renderer/components/settings/AgentToolsSettings'
import { AgentsSettings } from '@renderer/components/settings/AgentsSettings'
import { AppearanceSettings } from '@renderer/components/settings/AppearanceSettings'
import { EnvironmentSettings } from '@renderer/components/settings/EnvironmentSettings'
import { OpenSourceLicenses } from '@renderer/components/settings/OpenSourceLicenses'
import { SourceControlSettings } from '@renderer/components/settings/SourceControlSettings'

/** `section` scrolls one section into view, e.g. from the pull requests' "Connect GitHub". */
export interface SettingsSearch {
  readonly section?: string
}

export const Route = createFileRoute('/settings')({
  validateSearch: (raw: Record<string, unknown>): SettingsSearch =>
    typeof raw.section === 'string' && /^[a-z-]{1,40}$/.test(raw.section)
      ? { section: raw.section }
      : {},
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
  const { section } = Route.useSearch()
  useEffect(() => {
    if (section) document.getElementById(section)?.scrollIntoView({ block: 'start' })
  }, [section])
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
        id="agent-tools"
        title="Agent tools"
        description="Let Claude Code and Codex drive your projects' browsers through dbrowser's MCP server."
      >
        <AgentToolsSettings />
      </SettingsSection>
      <SettingsSection
        id="source-control"
        title="Source control"
        description="Where the Pull Requests list reads from."
      >
        <SourceControlSettings />
      </SettingsSection>
      <SettingsSection
        id="environment"
        title="Environment"
        description="Secrets every project's terminals and dev server get, unless the project sets the same name itself."
      >
        <EnvironmentSettings />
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
