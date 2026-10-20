/**
 * The Files tab: each `.env*` file in the project folder with its
 * variables. Editing a value, adding a variable and removing one each
 * rewrite only that variable's line; comments and the rest of the file are
 * kept. A file too large to edit is listed read-only. Variables whose names
 * dbrowser cannot write (dotenv also allows `.` and `-`) are read-only too.
 */
import { CheckIcon, PencilIcon, PlusIcon, Trash2Icon, XIcon } from 'lucide-react'
import { useId, useState } from 'react'

import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { Label } from '@renderer/components/ui/label'
import { Textarea } from '@renderer/components/ui/textarea'
import { useProjectEnvStore } from '@renderer/projectEnvStore'
import {
  envActionKey,
  envFileGitNotice,
  envKeyError,
  envValueError,
  isEditableFileKey,
  type ProjectEnvState
} from '@renderer/projectEnvStore.logic'
import { isEnvFileName, type ProjectEnvFile } from '@shared/contracts/projectEnv'
import { ConfirmRemoveDialog } from './ConfirmRemoveDialog'

const READ_ONLY_KEY =
  'Edit this variable in the file: dbrowser writes names made of letters, digits and underscores only.'

/** An input for a value: one line, or a text area once the value has line breaks. */
function ValueInput({
  value,
  onChange,
  label,
  invalid
}: {
  value: string
  onChange: (value: string) => void
  label: string
  invalid: boolean
}): React.JSX.Element {
  return value.includes('\n') ? (
    <Textarea
      size="sm"
      aria-label={label}
      aria-invalid={invalid || undefined}
      className="font-mono"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ) : (
    <Input
      size="sm"
      aria-label={label}
      aria-invalid={invalid || undefined}
      className="font-mono"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}

function FileEntryRow({
  projectId,
  file,
  entryKey,
  value,
  pending,
  error
}: {
  projectId: string
  file: ProjectEnvFile
  entryKey: string
  value: string
  pending: boolean
  error: string | undefined
}): React.JSX.Element {
  const setFileValue = useProjectEnvStore((state) => state.setFileValue)
  const [draft, setDraft] = useState<string | null>(null)
  const editable = isEditableFileKey(entryKey)
  const draftError = draft === null ? null : envValueError(draft)

  const save = (): void => {
    if (draft === null || draftError) return
    void setFileValue(projectId, file.name, entryKey, draft)
      .then(() => setDraft(null))
      .catch(() => {
        // Shown inline from the store's error state.
      })
  }

  const remove = (): void => {
    void setFileValue(projectId, file.name, entryKey, null).catch(() => {})
  }

  return (
    <li className="flex flex-col gap-1 py-1.5">
      <div className="flex items-start gap-2">
        <span
          className="w-2/5 shrink-0 truncate pt-1 font-mono text-foreground text-xs"
          title={entryKey}
        >
          {entryKey}
        </span>
        <div className="min-w-0 flex-1">
          {draft === null ? (
            <p className="whitespace-pre-wrap break-all pt-1 font-mono text-muted-foreground text-xs">
              {value === '' ? <span className="italic">empty</span> : value}
            </p>
          ) : (
            <ValueInput
              value={draft}
              onChange={setDraft}
              label={`Value of ${entryKey} in ${file.name}`}
              invalid={draftError !== null}
            />
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {draft === null ? (
            <>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={`Edit ${entryKey}`}
                title={editable ? `Edit ${entryKey}` : READ_ONLY_KEY}
                disabled={!editable || pending}
                onClick={() => setDraft(value)}
              >
                <PencilIcon />
              </Button>
              <RemoveEntryButton
                fileName={file.name}
                entryKey={entryKey}
                disabled={!editable || pending}
                title={editable ? `Remove ${entryKey}` : READ_ONLY_KEY}
                onConfirm={remove}
              />
            </>
          ) : (
            <>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={`Save ${entryKey}`}
                disabled={pending || draftError !== null}
                onClick={save}
              >
                <CheckIcon />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Cancel editing"
                onClick={() => setDraft(null)}
              >
                <XIcon />
              </Button>
            </>
          )}
        </div>
      </div>
      {draftError ? <p className="text-destructive-foreground text-xs">{draftError}</p> : null}
      {error ? <p className="text-destructive-foreground text-xs">{error}</p> : null}
    </li>
  )
}

function RemoveEntryButton({
  fileName,
  entryKey,
  disabled,
  title,
  onConfirm
}: {
  fileName: string
  entryKey: string
  disabled: boolean
  title: string
  onConfirm: () => void
}): React.JSX.Element {
  const [confirming, setConfirming] = useState(false)
  return (
    <>
      <Button
        size="icon-xs"
        variant="ghost-destructive"
        aria-label={`Remove ${entryKey}`}
        title={title}
        disabled={disabled}
        onClick={() => setConfirming(true)}
      >
        <Trash2Icon />
      </Button>
      <ConfirmRemoveDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Remove ${entryKey}?`}
        description={`Removes every line of ${entryKey} from ${fileName}. Other lines and comments are kept.`}
        confirmLabel="Remove"
        onConfirm={onConfirm}
      />
    </>
  )
}

/** Adds a variable to `fileName`, or, without one, to a file the user names (created on save). */
function AddVariableForm({
  projectId,
  fileName,
  takenKeys,
  pendingKeys,
  errors
}: {
  projectId: string
  fileName: string | null
  takenKeys: readonly string[]
  pendingKeys: readonly string[]
  errors: Readonly<Record<string, string>>
}): React.JSX.Element {
  const setFileValue = useProjectEnvStore((state) => state.setFileValue)
  const id = useId()
  const [name, setName] = useState('.env')
  const [key, setKey] = useState('')
  const [value, setValue] = useState('')
  const [submitted, setSubmitted] = useState<string | null>(null)
  const target = fileName ?? name
  const nameError = fileName === null && !isEnvFileName(name) ? 'Use .env or .env.<suffix>.' : null
  const keyError = key === '' ? null : envKeyError(key, takenKeys)
  const valueError = envValueError(value)
  const actionKey = envActionKey({ type: 'file', name: target, key })
  const pending = pendingKeys.includes(actionKey)
  const failure = submitted === actionKey ? errors[actionKey] : undefined
  const canAdd = key !== '' && !keyError && !valueError && !nameError && !pending

  const add = (event: React.FormEvent): void => {
    event.preventDefault()
    if (!canAdd) return
    setSubmitted(actionKey)
    void setFileValue(projectId, target, key, value)
      .then(() => {
        setKey('')
        setValue('')
      })
      .catch(() => {})
  }

  return (
    <form onSubmit={add} className="flex flex-col gap-1 pt-2">
      <div className="flex flex-wrap items-end gap-2">
        {fileName === null ? (
          <div className="flex w-36 flex-col gap-1">
            <Label htmlFor={`${id}-file`} className="text-xs">
              File
            </Label>
            <Input
              id={`${id}-file`}
              size="sm"
              className="font-mono"
              aria-invalid={nameError !== null || undefined}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
        ) : null}
        <div className="flex w-48 flex-col gap-1">
          <Label htmlFor={`${id}-key`} className="text-xs">
            Name
          </Label>
          <Input
            id={`${id}-key`}
            size="sm"
            className="font-mono"
            placeholder="API_URL"
            aria-invalid={keyError !== null || undefined}
            value={key}
            onChange={(event) => setKey(event.target.value)}
          />
        </div>
        <div className="flex min-w-40 flex-1 flex-col gap-1">
          <Label htmlFor={`${id}-value`} className="text-xs">
            Value
          </Label>
          <Input
            id={`${id}-value`}
            size="sm"
            className="font-mono"
            aria-invalid={valueError !== null || undefined}
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        </div>
        <Button type="submit" size="sm" variant="outline" disabled={!canAdd}>
          <PlusIcon className="size-3.5" />
          Add
        </Button>
      </div>
      {[nameError, keyError, valueError, failure].map((message, index) =>
        message ? (
          <p key={index} className="text-destructive-foreground text-xs">
            {message}
          </p>
        ) : null
      )}
    </form>
  )
}

function EnvFileCard({
  projectId,
  file,
  entry
}: {
  projectId: string
  file: ProjectEnvFile
  entry: ProjectEnvState
}): React.JSX.Element {
  const notice = envFileGitNotice(file)
  return (
    <div className="flex flex-col gap-1 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="font-mono font-medium text-foreground text-xs">{file.name}</h4>
        {notice === 'not-ignored' ? (
          <Badge variant="warning">Not ignored by git — values may be committed</Badge>
        ) : notice === 'unknown' ? (
          <Badge variant="outline">Git status unknown</Badge>
        ) : null}
      </div>
      {file.raw === null ? (
        <p className="text-muted-foreground text-xs">
          This file is too large or could not be read, so it is not shown or edited here.
        </p>
      ) : (
        <>
          {file.entries.length === 0 ? (
            <p className="text-muted-foreground text-xs">No variables.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border">
              {file.entries.map(({ key, value }) => {
                const actionKey = envActionKey({ type: 'file', name: file.name, key })
                return (
                  <FileEntryRow
                    key={key}
                    projectId={projectId}
                    file={file}
                    entryKey={key}
                    value={value}
                    pending={entry.pending.includes(actionKey)}
                    error={entry.errors[actionKey]}
                  />
                )
              })}
            </ul>
          )}
          <AddVariableForm
            projectId={projectId}
            fileName={file.name}
            takenKeys={file.entries.map((variable) => variable.key)}
            pendingKeys={entry.pending}
            errors={entry.errors}
          />
        </>
      )}
    </div>
  )
}

export function EnvFilesPanel({
  projectId,
  entry
}: {
  projectId: string
  entry: ProjectEnvState
}): React.JSX.Element | null {
  const files = entry.snapshot?.files ?? []
  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-xs">
        The project&apos;s own .env files, which Vite loads. Overrides and secrets win over the same
        names here.
      </p>
      {files.length === 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-muted-foreground text-xs">
            No .env files in the project folder. Adding a variable creates the file.
          </p>
          <AddVariableForm
            projectId={projectId}
            fileName={null}
            takenKeys={[]}
            pendingKeys={entry.pending}
            errors={entry.errors}
          />
        </div>
      ) : (
        files.map((file) => (
          <EnvFileCard key={file.name} projectId={projectId} file={file} entry={entry} />
        ))
      )}
    </div>
  )
}
