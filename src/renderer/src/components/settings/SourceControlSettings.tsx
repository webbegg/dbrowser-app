/**
 * Settings → Source control: the GitHub row the pull request list reads with.
 * It says where the credential comes from (a token saved here, `GH_TOKEN` /
 * `GITHUB_TOKEN`, or the GitHub CLI) and whose account it is, and takes a
 * token to save. The token goes to the main process, which encrypts it with
 * the OS keychain; this page only ever gets the status back.
 */
import { ExternalLinkIcon, GithubIcon } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'

import {
  GITHUB_FINE_GRAINED_TOKEN_URL,
  type GitHubAuthSource,
  type GitHubAuthStatus
} from '@shared/contracts/sourceControl'
import { cn } from '@renderer/lib/utils'
import { useSourceControlStore } from '@renderer/sourceControlStore'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { RefreshIcon } from '../ui/refresh-icon'
import { SettingsGroup } from './SettingsGroup'

const SOURCE_LABELS: Record<GitHubAuthSource, string> = {
  settings: 'Token saved in dbrowser',
  env: 'GH_TOKEN / GITHUB_TOKEN environment variable',
  gh: 'GitHub CLI (gh auth token)',
  none: 'Not connected'
}

function statusDot(status: GitHubAuthStatus | null): string {
  if (status === null) return 'bg-muted-foreground/35'
  if (status.source === 'none' || status.problem) return 'bg-warning'
  return 'bg-success'
}

function statusSummary(status: GitHubAuthStatus | null, checking: boolean): string {
  if (status === null) return checking ? 'Checking…' : 'Status unknown'
  if (status.source === 'none') {
    return 'Not connected. Pull requests need a GitHub token.'
  }
  const account = status.login ? `Signed in as ${status.login}` : 'Connected'
  return status.problem
    ? `${SOURCE_LABELS[status.source]} — ${status.problem}`
    : `${account} · ${SOURCE_LABELS[status.source]}`
}

export function SourceControlSettings(): React.JSX.Element {
  const status = useSourceControlStore((state) => state.gitHub)
  const checking = useSourceControlStore((state) => state.checking)
  const saving = useSourceControlStore((state) => state.saving)
  const error = useSourceControlStore((state) => state.error)
  const load = useSourceControlStore((state) => state.load)
  const refresh = useSourceControlStore((state) => state.refresh)
  const saveToken = useSourceControlStore((state) => state.saveToken)
  const clearToken = useSourceControlStore((state) => state.clearToken)
  const [token, setToken] = useState('')

  useEffect(() => {
    void load()
  }, [load])

  const onSubmit = (event: FormEvent): void => {
    event.preventDefault()
    if (token.trim().length === 0) return
    saveToken(token)
      .then(() => setToken(''))
      .catch(() => undefined)
  }

  const canStoreToken = status?.canStoreToken !== false

  return (
    <SettingsGroup>
      <div className="flex items-start gap-3 px-4 py-3" data-slot="settings-row">
        <span className="relative mt-0.5 inline-flex size-5 shrink-0 items-center justify-center">
          <GithubIcon className="size-4.5 text-foreground/80" aria-hidden />
          <span
            className={cn(
              'pointer-events-none absolute -left-0.5 -top-0.5 size-2 rounded-full ring-2 ring-background',
              statusDot(status)
            )}
            aria-hidden
          />
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-sm font-medium">GitHub</span>
          <span className="text-xs text-muted-foreground">{statusSummary(status, checking)}</span>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void refresh()}
          disabled={checking}
          aria-label="Check GitHub again"
        >
          <RefreshIcon size="sm" refreshing={checking} />
          Check again
        </Button>
      </div>

      <form className="flex flex-col gap-2 px-4 py-3" data-slot="settings-row" onSubmit={onSubmit}>
        <label htmlFor="github-token" className="text-xs font-medium">
          Personal access token
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            id="github-token"
            type="password"
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1"
            placeholder={status?.source === 'settings' ? 'Replace the saved token' : 'github_pat_…'}
            value={token}
            onChange={(event) => setToken(event.currentTarget.value)}
            disabled={!canStoreToken || saving}
          />
          <Button
            type="submit"
            size="sm"
            disabled={!canStoreToken || saving || token.trim().length === 0}
          >
            Save
          </Button>
          {status?.source === 'settings' ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => void clearToken().catch(() => undefined)}
            >
              Clear
            </Button>
          ) : null}
        </div>
        {error ? <p className="text-xs text-destructive-foreground">{error}</p> : null}
        <p className="text-xs text-muted-foreground">
          {canStoreToken
            ? 'Saved encrypted with your system keychain, and used before GH_TOKEN and the GitHub CLI. '
            : 'This system offers no encryption for saved secrets, so a token cannot be saved here. '}
          Create a{' '}
          <a
            href={GITHUB_FINE_GRAINED_TOKEN_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground"
          >
            fine-grained token
            <ExternalLinkIcon aria-hidden className="size-3" />
          </a>{' '}
          with “Pull requests: Read and write” access to your repositories, so you can review and
          comment on pull requests here. If the GitHub CLI is installed, running{' '}
          <code className="rounded bg-muted px-1 py-px text-2xs">gh auth login</code> also works.
        </p>
      </form>
    </SettingsGroup>
  )
}
