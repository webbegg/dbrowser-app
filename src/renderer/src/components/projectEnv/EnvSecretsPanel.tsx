/**
 * The Secrets tab: variables kept encrypted with the OS keychain and
 * injected like overrides (a secret wins over an override). Only their
 * names are listed; Reveal fetches one value and shows it until hidden,
 * keeping it in this row's state only. Setting, replacing and deleting each
 * ask first. Without OS encryption nothing can be saved, and the tab says so.
 *
 * The panel knows no scope: its caller hands it the secret keys (with each
 * row's pending and error state), whether encryption is available, the
 * actions that write, reveal and delete them, and (optionally) the copy that
 * says where the secrets go; a project's copy by default.
 */
import { EyeIcon, EyeOffIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { useId, useState } from 'react'

import { Alert, AlertDescription } from '@renderer/components/ui/alert'
import { Button } from '@renderer/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle
} from '@renderer/components/ui/dialog'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { envKeyError, envValueError } from '@renderer/projectEnvStore.logic'
import { ConfirmRemoveDialog } from './ConfirmRemoveDialog'

const MASK = '••••••••'

/** One listed secret: its key and the state of the last action on it. */
export interface SecretsPanelItem {
  readonly key: string
  /** An action on this secret is in flight. */
  readonly pending?: boolean
  /** Why the last action on this secret failed. */
  readonly error?: string
}

/** What the panel does with secrets; each rejects with the message to show. */
export interface SecretsPanelActions {
  readonly setSecret: (key: string, value: string) => Promise<void>
  readonly deleteSecret: (key: string) => Promise<void>
  /** The stored value, or `null` when the secret no longer exists. */
  readonly revealSecret: (key: string) => Promise<string | null>
}

/** The sentences that depend on where the secrets go. */
export interface SecretsPanelCopy {
  readonly intro: string
  readonly unavailable: string
  readonly dialogDescription: string
  readonly deleteDescription: string
}

const PROJECT_SECRETS_COPY: SecretsPanelCopy = {
  intro:
    'Encrypted with your system keychain and injected like overrides; a secret wins over an override with the same name.',
  unavailable:
    'This system offers no encryption for dbrowser to use, so secrets cannot be saved or read. Use overrides for values that are not sensitive.',
  dialogDescription:
    "Stored encrypted with your system keychain and injected into this project's dev server and new terminals.",
  deleteDescription:
    'The secret is removed from dbrowser. New dev server runs and terminals no longer get it.'
}

/** Sets a new secret, or replaces one (`fixedKey`). Saving is the confirmation. */
function SecretDialog({
  setSecret,
  description,
  open,
  onOpenChange,
  fixedKey,
  takenKeys
}: {
  setSecret: SecretsPanelActions['setSecret']
  description: string
  open: boolean
  onOpenChange: (open: boolean) => void
  fixedKey: string | null
  takenKeys: readonly string[]
}): React.JSX.Element {
  const id = useId()
  const [key, setKey] = useState('')
  const [value, setValue] = useState('')
  const [failure, setFailure] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const name = fixedKey ?? key
  const keyError = fixedKey === null && key !== '' ? envKeyError(key, takenKeys) : null
  const valueError = envValueError(value)
  const canSave = name !== '' && !keyError && !valueError && !saving

  const close = (next: boolean): void => {
    onOpenChange(next)
    if (next) return
    // The typed value leaves with the dialog.
    setKey('')
    setValue('')
    setFailure(null)
  }

  const save = (event: React.FormEvent): void => {
    event.preventDefault()
    if (!canSave) return
    setSaving(true)
    setFailure(null)
    void setSecret(name, value)
      .then(() => close(false))
      .catch((cause: unknown) => {
        setFailure(cause instanceof Error ? cause.message : 'An error occurred.')
      })
      .finally(() => setSaving(false))
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogPopup>
        <form onSubmit={save} className="contents">
          <DialogHeader>
            <DialogTitle>{fixedKey === null ? 'Add a secret' : `Replace ${fixedKey}`}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <DialogPanel className="flex flex-col gap-3">
            {fixedKey === null ? (
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${id}-key`}>Name</Label>
                <Input
                  id={`${id}-key`}
                  className="font-mono"
                  placeholder="API_TOKEN"
                  aria-invalid={keyError !== null || undefined}
                  value={key}
                  onChange={(event) => setKey(event.target.value)}
                />
                {keyError ? (
                  <p className="text-destructive-foreground text-xs">{keyError}</p>
                ) : null}
              </div>
            ) : null}
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-value`}>Value</Label>
              <Input
                id={`${id}-value`}
                type="password"
                autoComplete="off"
                className="font-mono"
                aria-invalid={valueError !== null || undefined}
                value={value}
                onChange={(event) => setValue(event.target.value)}
              />
              {valueError ? (
                <p className="text-destructive-foreground text-xs">{valueError}</p>
              ) : null}
            </div>
            {failure ? <p className="text-destructive-foreground text-xs">{failure}</p> : null}
          </DialogPanel>
          <DialogFooter>
            <DialogClose render={<Button variant="ghost" />}>Cancel</DialogClose>
            <Button type="submit" disabled={!canSave}>
              {fixedKey === null ? 'Add secret' : 'Replace secret'}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  )
}

function SecretRow({
  actions,
  copy,
  secretKey,
  editable,
  pending,
  error
}: {
  actions: SecretsPanelActions
  copy: SecretsPanelCopy
  secretKey: string
  editable: boolean
  pending: boolean
  error: string | undefined
}): React.JSX.Element {
  // Only this row holds a revealed value, and only while it is shown.
  const [revealed, setRevealed] = useState<string | null>(null)
  const [revealError, setRevealError] = useState<string | null>(null)
  const [replacing, setReplacing] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)

  const toggleReveal = (): void => {
    if (revealed !== null) {
      setRevealed(null)
      return
    }
    setRevealError(null)
    void actions
      .revealSecret(secretKey)
      .then((value) => {
        if (value === null) setRevealError('This secret no longer exists.')
        else setRevealed(value)
      })
      .catch((cause: unknown) => {
        setRevealError(cause instanceof Error ? cause.message : 'An error occurred.')
      })
  }

  return (
    <li className="flex flex-col gap-1 py-1.5">
      <div className="flex items-start gap-2">
        <span
          className="w-2/5 shrink-0 truncate pt-1 font-mono text-foreground text-xs"
          title={secretKey}
        >
          {secretKey}
        </span>
        <p className="min-w-0 flex-1 whitespace-pre-wrap break-all pt-1 font-mono text-muted-foreground text-xs">
          {revealed ?? MASK}
        </p>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={revealed === null ? `Reveal ${secretKey}` : `Hide ${secretKey}`}
            aria-pressed={revealed !== null}
            disabled={!editable}
            onClick={toggleReveal}
          >
            {revealed === null ? <EyeIcon /> : <EyeOffIcon />}
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={`Replace ${secretKey}`}
            disabled={!editable || pending}
            onClick={() => {
              setRevealed(null)
              setReplacing(true)
            }}
          >
            <PencilIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost-destructive"
            aria-label={`Delete ${secretKey}`}
            disabled={!editable || pending}
            onClick={() => setConfirmingDelete(true)}
          >
            <Trash2Icon />
          </Button>
        </div>
      </div>
      {revealError ? <p className="text-destructive-foreground text-xs">{revealError}</p> : null}
      {error ? <p className="text-destructive-foreground text-xs">{error}</p> : null}
      <SecretDialog
        setSecret={actions.setSecret}
        description={copy.dialogDescription}
        open={replacing}
        onOpenChange={setReplacing}
        fixedKey={secretKey}
        takenKeys={[]}
      />
      <ConfirmRemoveDialog
        open={confirmingDelete}
        onOpenChange={setConfirmingDelete}
        title={`Delete ${secretKey}?`}
        description={copy.deleteDescription}
        confirmLabel="Delete"
        onConfirm={() => {
          setRevealed(null)
          void actions.deleteSecret(secretKey).catch(() => {
            // Shown in the row from the caller's error state.
          })
        }}
      />
    </li>
  )
}

export function EnvSecretsPanel({
  secrets,
  available,
  actions,
  copy = PROJECT_SECRETS_COPY
}: {
  secrets: readonly SecretsPanelItem[]
  /** Whether the system offers encryption; without it nothing can be saved or read. */
  available: boolean
  actions: SecretsPanelActions
  copy?: SecretsPanelCopy
}): React.JSX.Element {
  const [adding, setAdding] = useState(false)
  const keys = secrets.map((secret) => secret.key)

  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-xs">{copy.intro}</p>
      {available ? null : (
        <Alert variant="warning">
          <AlertDescription>{copy.unavailable}</AlertDescription>
        </Alert>
      )}
      {secrets.length === 0 ? (
        <p className="text-muted-foreground text-xs">No secrets.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {secrets.map((secret) => (
            <SecretRow
              key={secret.key}
              actions={actions}
              copy={copy}
              secretKey={secret.key}
              editable={available}
              pending={secret.pending ?? false}
              error={secret.error}
            />
          ))}
        </ul>
      )}
      <div>
        <Button size="sm" variant="outline" disabled={!available} onClick={() => setAdding(true)}>
          <PlusIcon className="size-3.5" />
          Add secret
        </Button>
      </div>
      <SecretDialog
        setSecret={actions.setSecret}
        description={copy.dialogDescription}
        open={adding}
        onOpenChange={setAdding}
        fixedKey={null}
        takenKeys={keys}
      />
    </div>
  )
}
