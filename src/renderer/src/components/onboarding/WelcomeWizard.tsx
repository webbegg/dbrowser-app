// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * First-run welcome wizard, rendered at `/welcome` outside the app shell:
 * Agents (Claude Code and Codex readiness) → Projects (add the first
 * project). Every step can be skipped, and finishing records
 * `onboardingCompletedAt`; Settings can reset it to run the wizard again.
 *
 * Reduced from upstream: the Connect (multi-machine) stage, history import,
 * managed Codex setup and the inline install terminal are dropped. Install and
 * sign-in show the vendor command to copy into a terminal instead, with a
 * "Check again" re-probe.
 */
import { ArrowRightIcon, BotIcon, CheckIcon, FolderPlusIcon, TerminalIcon } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import type { ServerProvider, ServerProviderKind } from '@shared/contracts/provider'
import { useClientSettingsStore } from '@renderer/clientSettingsStore'
import { toOnboardingPlatform } from '@renderer/onboarding/onboardingPlatform'
import {
  getOnboardingProviderState,
  resolveOnboardingProviderInstallCommand,
  resolveOnboardingProviderLoginCommand,
  selectOnboardingProvidersByDriver,
  type OnboardingPlatform
} from '@renderer/onboarding/providerReadiness.logic'
import { useProvidersStore } from '@renderer/providersStore'
import { CommandBlock } from '../CommandBlock'
import { getProviderSummary, getProviderVersionLabel } from '../settings/providerStatus'
import { Button } from '../ui/button'
import { Dialog } from '../ui/dialog'
import { RefreshIcon } from '../ui/refresh-icon'
import { toastManager } from '../ui/toast'
import { WizardHeader, WizardPanel, WizardPopup, WizardSteps } from '../ui/wizard'

type WizardStep = 'agents' | 'projects'

const ONBOARDING_STAGES = ['Agents', 'Projects'] as const
const PRIMARY_AGENT_DRIVERS = ['codex', 'claudeAgent'] as const satisfies ServerProviderKind[]
const AGENT_DISPLAY_NAMES: Record<ServerProviderKind, string> = {
  claudeAgent: 'Claude Code',
  codex: 'Codex'
}

export function WelcomeWizard({
  onDone
}: {
  /** Called after onboarding is saved; `addProject` asks to open the add-project view. */
  readonly onDone: (options: { readonly addProject: boolean }) => void | Promise<void>
}): React.JSX.Element {
  const setOnboardingCompleted = useClientSettingsStore((state) => state.setOnboardingCompleted)
  const [step, setStep] = useState<WizardStep>('agents')
  const [finishing, setFinishing] = useState(false)
  const finishingRef = useRef(false)
  const stageIndex = step === 'projects' ? 1 : 0

  const finish = async (addProject: boolean): Promise<void> => {
    if (finishingRef.current) return
    finishingRef.current = true
    setFinishing(true)
    try {
      await setOnboardingCompleted(true)
      await onDone({ addProject })
    } catch {
      toastManager.add({
        type: 'error',
        title: 'Could not finish setup',
        description: 'Your settings could not be saved. Try again.'
      })
    } finally {
      finishingRef.current = false
      setFinishing(false)
    }
  }

  return (
    <Dialog open disablePointerDismissal onOpenChange={(_, event) => event.cancel()}>
      <WizardPopup bottomStickOnMobile={false} showCloseButton={false}>
        <WizardHeader title="Set up dbrowser">
          <WizardSteps
            steps={ONBOARDING_STAGES}
            currentStep={stageIndex}
            isStepDisabled={(index) => finishing || index >= stageIndex}
            onStepChange={(index) => {
              if (finishing || index > stageIndex) return
              setStep(index === 0 ? 'agents' : 'projects')
            }}
          />
        </WizardHeader>
        <WizardPanel>
          {step === 'agents' ? (
            <AgentsStep onContinue={() => setStep('projects')} />
          ) : (
            <ProjectsStep
              finishing={finishing}
              onAddProject={() => void finish(true)}
              onSkip={() => void finish(false)}
            />
          )}
        </WizardPanel>
      </WizardPopup>
    </Dialog>
  )
}

function StepShell({
  title,
  description,
  children
}: {
  readonly title: string
  readonly description?: string
  readonly children?: ReactNode
}): React.JSX.Element {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
      {description ? (
        <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">{description}</p>
      ) : null}
      {children}
    </>
  )
}

/** The platform of the machine running the CLIs; POSIX commands until it is known. */
function useOnboardingPlatform(): OnboardingPlatform {
  const [platform, setPlatform] = useState<OnboardingPlatform>('unknown')
  useEffect(() => {
    const bridge = (window as Partial<Pick<Window, 'desktopBridge'>>).desktopBridge
    if (!bridge?.getAppInfo) return
    let active = true
    bridge
      .getAppInfo()
      .then((info) => {
        if (active) setPlatform(toOnboardingPlatform(info.platform))
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])
  return platform
}

function AgentsStep({ onContinue }: { readonly onContinue: () => void }): React.JSX.Element {
  const providers = useProvidersStore((state) => state.providers)
  const refreshing = useProvidersStore((state) => state.refreshing)
  const error = useProvidersStore((state) => state.error)
  const refresh = useProvidersStore((state) => state.refresh)
  const platform = useOnboardingPlatform()
  const byDriver = useMemo(() => selectOnboardingProvidersByDriver(providers), [providers])

  // Re-probe on entry so freshly installed CLIs show up without a manual refresh.
  useEffect(() => {
    void refresh()
  }, [refresh])

  return (
    <StepShell
      title="Connect your agents"
      description="Choose an agent to start coding. You can add more later."
    >
      <div className="mt-5 space-y-1.5">
        {PRIMARY_AGENT_DRIVERS.map((driver) => (
          <AgentCard
            key={driver}
            driver={driver}
            provider={byDriver.get(driver)}
            platform={platform}
          />
        ))}
      </div>
      {error ? <p className="mt-3 text-xs text-destructive-foreground">{error}</p> : null}
      <div className="mt-6 flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" disabled={refreshing} onClick={() => void refresh()}>
          <RefreshIcon refreshing={refreshing} />
          Check again
        </Button>
        <Button autoFocus onClick={onContinue}>
          Continue
          <ArrowRightIcon className="size-3.5" />
        </Button>
      </div>
    </StepShell>
  )
}

function AgentCard({
  driver,
  provider,
  platform
}: {
  readonly driver: ServerProviderKind
  readonly provider: ServerProvider | undefined
  readonly platform: OnboardingPlatform
}): React.JSX.Element {
  const [setupOpen, setSetupOpen] = useState(false)
  const displayName = provider?.displayName || AGENT_DISPLAY_NAMES[driver]
  const summary = getProviderSummary(provider)
  const providerState = getOnboardingProviderState(provider)
  const versionLabel = getProviderVersionLabel(provider?.version)
  const setupCommands =
    providerState === 'install'
      ? [
          resolveOnboardingProviderInstallCommand(driver, platform),
          resolveOnboardingProviderLoginCommand(driver, platform)
        ]
      : providerState === 'signIn'
        ? [resolveOnboardingProviderLoginCommand(driver, platform)]
        : []
  const setupId = `onboarding-${driver}-setup`

  return (
    <div className="rounded-lg border border-border bg-background px-4 py-4">
      <div className="flex items-center gap-3">
        {driver === 'codex' ? (
          <TerminalIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        ) : (
          <BotIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        )}
        <div className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2 text-sm font-medium text-foreground">
            {displayName}
            {versionLabel ? (
              <span className="text-xs font-normal text-muted-foreground">{versionLabel}</span>
            ) : null}
          </span>
          <p className="mt-0.5 text-xs leading-relaxed break-words whitespace-pre-wrap text-muted-foreground">
            {providerState === 'ready' ? 'Ready to code.' : summary.headline}
            {providerState !== 'ready' && summary.detail ? ` · ${summary.detail}` : ''}
          </p>
        </div>
        <div className="shrink-0">
          {providerState === 'ready' ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-success-foreground">
              <CheckIcon className="size-3.5" />
              Ready
            </span>
          ) : providerState === 'checking' ? (
            <span className="text-xs text-muted-foreground">Checking...</span>
          ) : providerState === 'disabled' ? (
            <span className="text-xs text-muted-foreground">Disabled</span>
          ) : providerState === 'attention' ? (
            <span className="text-xs text-muted-foreground">Needs attention</span>
          ) : (
            <Button
              size="xs"
              variant="ghost"
              aria-expanded={setupOpen}
              aria-controls={setupId}
              onClick={() => setSetupOpen((open) => !open)}
            >
              <TerminalIcon className="size-3.5" />
              {providerState === 'signIn' ? 'Sign in' : 'Install'}
            </Button>
          )}
        </div>
      </div>
      {setupOpen && setupCommands.length > 0 ? (
        <div id={setupId} className="mt-3 space-y-2">
          <p className="text-xs text-muted-foreground">
            Review the command, run it in your terminal, then choose Check again.
          </p>
          {setupCommands.map((command) => (
            <CommandBlock key={command} command={command} />
          ))}
        </div>
      ) : null}
    </div>
  )
}

function ProjectsStep({
  finishing,
  onAddProject,
  onSkip
}: {
  readonly finishing: boolean
  readonly onAddProject: () => void
  readonly onSkip: () => void
}): React.JSX.Element {
  return (
    <StepShell
      title="Add your first project"
      description="Open a local folder or clone a Git repository. You can add more projects any time."
    >
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="ghost" disabled={finishing} onClick={onSkip}>
          Skip
        </Button>
        <Button autoFocus disabled={finishing} onClick={onAddProject}>
          <FolderPlusIcon className="size-3.5" />
          Add project
        </Button>
      </div>
    </StepShell>
  )
}
