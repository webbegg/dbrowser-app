// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * Holds back the app until the main-process settings load, so a fresh install
 * never flashes the main screen before the welcome wizard. Nothing renders
 * while pending. When onboarding was never completed, every route redirects
 * to `/welcome`.
 *
 * Simplified from upstream: dbrowser is single-machine and greenfield, so
 * there is no workspace-freshness heuristic and no "still connecting" timeout;
 * only an unreadable settings file shows a recovery screen.
 */
import { useLocation, useNavigate } from '@tanstack/react-router'
import { useEffect, type ReactNode } from 'react'

import { useClientSettingsStore } from '@renderer/clientSettingsStore'
import {
  resolveFirstRunDecision,
  shouldRedirectToWelcome
} from '@renderer/onboarding/firstRun.logic'
import { Button } from '../ui/button'
import { RefreshIcon } from '../ui/refresh-icon'

export function FirstRunGate({ children }: { readonly children: ReactNode }): ReactNode {
  const navigate = useNavigate()
  const pathname = useLocation({ select: (location) => location.pathname })
  const status = useClientSettingsStore((state) => state.status)
  const onboardingCompletedAt = useClientSettingsStore(
    (state) => state.settings?.onboardingCompletedAt
  )
  const hydrate = useClientSettingsStore((state) => state.hydrate)
  const decision = resolveFirstRunDecision({ status, onboardingCompletedAt })
  const redirect = shouldRedirectToWelcome(decision, pathname)

  useEffect(() => {
    void hydrate()
  }, [hydrate])

  useEffect(() => {
    if (redirect) void navigate({ to: '/welcome', replace: true })
  }, [navigate, redirect])

  if (decision === 'failed') return <SettingsReadFailure onRetry={() => void hydrate()} />
  if (decision === 'pending' || redirect) return null
  return children
}

function SettingsReadFailure({ onRetry }: { readonly onRetry: () => void }): React.JSX.Element {
  return (
    <main className="flex h-dvh min-h-0 items-center justify-center bg-background px-6 text-foreground">
      <div className="flex max-w-sm flex-col items-center text-center">
        <h1 className="text-lg font-semibold">Could not read settings</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Your saved settings could not be loaded.
        </p>
        <Button className="mt-5" size="sm" variant="outline" onClick={onRetry}>
          <RefreshIcon />
          Retry
        </Button>
      </div>
    </main>
  )
}
