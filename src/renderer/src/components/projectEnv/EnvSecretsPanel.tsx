/**
 * The Secrets tab: variables kept encrypted with the OS keychain and
 * injected like overrides (a secret wins over an override). Only their
 * names are listed; Reveal fetches one value and shows it until hidden,
 * keeping it in this row's state only. Setting, replacing and deleting each
 * ask first. Without OS encryption nothing can be saved, and the tab says so.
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
import { useProjectEnvStore } from '@renderer/projectEnvStore'
import {
  envActionKey,
  envKeyError,
  envValueError,
  type ProjectEnvState
} from '@renderer/projectEnvStore.logic'
import { ConfirmRemoveDialog } from './ConfirmRemoveDialog'

const MASK = '••••••••'

/** Sets a new secret, or replaces one (`fixedKey`). Saving is the confirmation. */
function SecretDialog({
  projectId,
  open,
  onOpenChange,
  fixedKey,
  takenKeys
}: {
  projectId: string
  open: boolean
  onOpenChange: (open: boolean) => void
  fixedKey: string | null
  takenKeys: readonly string[]
}): React.JSX.Element {
  const setSecret = useProjectEnvStore((state) => state.setSecret)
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
    void setSecret(projectId, name, value)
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
            <DialogDescription>
              Stored encrypted with your system keychain and injected into this project&apos;s dev
              server and new terminals.
            </DialogDescription>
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
  projectId,
  secretKey,
  editable,
  pending,
  error
}: {
  projectId: string
  secretKey: string
  editable: boolean
  pending: boolean
  error: string | undefined
}): React.JSX.Element {
  const revealSecret = useProjectEnvStore((state) => state.revealSecret)
  const deleteSecret = useProjectEnvStore((state) => state.deleteSecret)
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
    void revealSecret(projectId, secretKey)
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
        projectId={projectId}
        open={replacing}
        onOpenChange={setReplacing}
        fixedKey={secretKey}
        takenKeys={[]}
      />
      <ConfirmRemoveDialog
        open={confirmingDelete}
        onOpenChange={setConfirmingDelete}
        title={`Delete ${secretKey}?`}
        description="The secret is removed from dbrowser. New dev server runs and terminals no longer get it."
        confirmLabel="Delete"
        onConfirm={() => {
          setRevealed(null)
          void deleteSecret(projectId, secretKey).catch(() => {
            // Shown in the row from the store's error state.
          })
        }}
      />
    </li>
  )
}

export function EnvSecretsPanel({
  projectId,
  entry
}: {
  projectId: string
  entry: ProjectEnvState
}): React.JSX.Element {
  const [adding, setAdding] = useState(false)
  const secrets = entry.snapshot?.secrets ?? []
  const available = entry.snapshot?.secretsAvailable ?? false
  const keys = secrets.map((secret) => secret.key)

  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-xs">
        Encrypted with your system keychain and injected like overrides; a secret wins over an
        override with the same name.
      </p>
      {available ? null : (
        <Alert variant="warning">
          <AlertDescription>
            This system offers no encryption for dbrowser to use, so secrets cannot be saved or
            read. Use overrides for values that are not sensitive.
          </AlertDescription>
        </Alert>
      )}
      {secrets.length === 0 ? (
        <p className="text-muted-foreground text-xs">No secrets.</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {keys.map((key) => {
            const actionKey = envActionKey({ type: 'secret', key })
            return (
              <SecretRow
                key={key}
                projectId={projectId}
                secretKey={key}
                editable={available}
                pending={entry.pending.includes(actionKey)}
                error={entry.errors[actionKey]}
              />
            )
          })}
        </ul>
      )}
      <div>
        <Button size="sm" variant="outline" disabled={!available} onClick={() => setAdding(true)}>
          <PlusIcon className="size-3.5" />
          Add secret
        </Button>
      </div>
      <SecretDialog
        projectId={projectId}
        open={adding}
        onOpenChange={setAdding}
        fixedKey={null}
        takenKeys={keys}
      />
    </div>
  )
}
