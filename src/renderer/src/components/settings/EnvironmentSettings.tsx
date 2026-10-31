/**
 * Settings → Environment: the global secrets every project inherits. Only
 * their keys are listed; a value is fetched on explicit reveal. The list is
 * read on mount and again when the window regains focus, so a change made
 * in another window shows up.
 */
import { useEffect, useMemo } from 'react'

import {
  EnvSecretsPanel,
  type SecretsPanelActions,
  type SecretsPanelCopy
} from '@renderer/components/projectEnv/EnvSecretsPanel'
import { Alert, AlertDescription } from '@renderer/components/ui/alert'
import { useGlobalEnvStore } from '@renderer/globalEnvStore'
import { SettingsGroup } from './SettingsGroup'

const GLOBAL_SECRETS_COPY: SecretsPanelCopy = {
  intro:
    "Encrypted with your system keychain and given to every project's dev server and new terminals. A project override or secret with the same name wins.",
  unavailable:
    'This system offers no encryption for dbrowser to use, so global secrets cannot be saved or read. Export values in your shell profile instead.',
  dialogDescription:
    "Stored encrypted with your system keychain and injected into every project's dev server and new terminals.",
  deleteDescription:
    'The secret is removed from dbrowser. New dev server runs and terminals in every project no longer get it.'
}

export function EnvironmentSettings(): React.JSX.Element {
  const snapshot = useGlobalEnvStore((state) => state.snapshot)
  const loadError = useGlobalEnvStore((state) => state.loadError)
  const pending = useGlobalEnvStore((state) => state.pending)
  const errors = useGlobalEnvStore((state) => state.errors)
  const load = useGlobalEnvStore((state) => state.load)
  const setSecret = useGlobalEnvStore((state) => state.setSecret)
  const deleteSecret = useGlobalEnvStore((state) => state.deleteSecret)
  const revealSecret = useGlobalEnvStore((state) => state.revealSecret)

  useEffect(() => {
    void load()
    const onFocus = (): void => void load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])

  const actions = useMemo<SecretsPanelActions>(
    () => ({ setSecret, deleteSecret, revealSecret }),
    [deleteSecret, revealSecret, setSecret]
  )
  const secrets = (snapshot?.secrets ?? []).map(({ key }) => ({
    key,
    pending: pending.includes(key),
    error: errors[key]
  }))

  return (
    <SettingsGroup>
      <div className="flex flex-col gap-3 px-4 py-3" data-slot="settings-row">
        {loadError ? (
          <Alert variant="error">
            <AlertDescription>{loadError}</AlertDescription>
          </Alert>
        ) : null}
        <EnvSecretsPanel
          secrets={secrets}
          available={snapshot?.secretsAvailable ?? false}
          actions={actions}
          copy={GLOBAL_SECRETS_COPY}
        />
      </div>
    </SettingsGroup>
  )
}
