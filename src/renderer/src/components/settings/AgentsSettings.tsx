/**
 * Settings → Agents: the Claude Code and Codex status rows (headline wording
 * from the provider summary), a Refresh button, and a way to re-run onboarding.
 */
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useMemo } from 'react'

import type { ServerProvider, ServerProviderKind } from '@shared/contracts/provider'
import { useClientSettingsStore } from '@renderer/clientSettingsStore'
import { cn } from '@renderer/lib/utils'
import { selectOnboardingProvidersByDriver } from '@renderer/onboarding/providerReadiness.logic'
import { useProvidersStore } from '@renderer/providersStore'
import { Button } from '../ui/button'
import { RefreshIcon } from '../ui/refresh-icon'
import { toastManager } from '../ui/toast'
import {
  getProviderSummary,
  getProviderVersionLabel,
  PROVIDER_STATUS_STYLES,
  type ProviderStatusKey
} from './providerStatus'
import { SettingsGroup } from './SettingsGroup'

const AGENT_ORDER = ['claudeAgent', 'codex'] as const satisfies ServerProviderKind[]
const AGENT_DISPLAY_NAMES: Record<ServerProviderKind, string> = {
  claudeAgent: 'Claude Code',
  codex: 'Codex'
}

function ProviderRow({
  kind,
  provider
}: {
  readonly kind: ServerProviderKind
  readonly provider: ServerProvider | undefined
}): React.JSX.Element {
  const summary = getProviderSummary(provider)
  const versionLabel = getProviderVersionLabel(provider?.version)
  const statusKey: ProviderStatusKey | null = provider ? provider.status : null
  return (
    <div className="flex items-start gap-3 px-4 py-3" data-slot="settings-row">
      <span
        className={cn(
          'mt-1.5 size-2 shrink-0 rounded-full',
          statusKey ? PROVIDER_STATUS_STYLES[statusKey].dot : 'bg-muted-foreground/30'
        )}
        aria-hidden
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-baseline gap-2 text-sm font-medium">
          {provider?.displayName || AGENT_DISPLAY_NAMES[kind]}
          {versionLabel ? (
            <span className="text-xs font-normal text-muted-foreground">{versionLabel}</span>
          ) : null}
        </span>
        <span className="text-xs text-muted-foreground">
          {summary.headline}
          {summary.detail ? ` — ${summary.detail}` : ''}
        </span>
      </div>
    </div>
  )
}

export function AgentsSettings(): React.JSX.Element {
  const navigate = useNavigate()
  const providers = useProvidersStore((state) => state.providers)
  const refreshing = useProvidersStore((state) => state.refreshing)
  const error = useProvidersStore((state) => state.error)
  const load = useProvidersStore((state) => state.load)
  const refresh = useProvidersStore((state) => state.refresh)
  const setOnboardingCompleted = useClientSettingsStore((state) => state.setOnboardingCompleted)
  const byDriver = useMemo(() => selectOnboardingProvidersByDriver(providers), [providers])

  useEffect(() => {
    void load()
  }, [load])

  const runOnboardingAgain = async (): Promise<void> => {
    try {
      await setOnboardingCompleted(false)
      await navigate({ to: '/welcome' })
    } catch {
      toastManager.add({
        type: 'error',
        title: 'Could not reset onboarding',
        description: 'Your settings could not be saved. Try again.'
      })
    }
  }

  return (
    <SettingsGroup>
      <div className="flex items-center justify-between gap-3 px-4 py-3" data-slot="settings-row">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm font-medium">Coding agents</span>
          <span className="text-xs text-muted-foreground">
            {error ?? 'dbrowser looks for the Claude Code and Codex CLIs on your PATH.'}
          </span>
        </div>
        <Button size="sm" variant="outline" disabled={refreshing} onClick={() => void refresh()}>
          <RefreshIcon refreshing={refreshing} />
          Refresh
        </Button>
      </div>
      {AGENT_ORDER.map((kind) => (
        <ProviderRow key={kind} kind={kind} provider={byDriver.get(kind)} />
      ))}
      <div className="flex items-center justify-between gap-3 px-4 py-3" data-slot="settings-row">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm font-medium">Onboarding</span>
          <span className="text-xs text-muted-foreground">
            Walk through agent setup and adding a project again.
          </span>
        </div>
        <Button size="sm" variant="outline" onClick={() => void runOnboardingAgain()}>
          Run onboarding again
        </Button>
      </div>
    </SettingsGroup>
  )
}
