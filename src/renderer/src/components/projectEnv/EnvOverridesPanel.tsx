/**
 * The Overrides tab: plain variables dbrowser keeps for the project and
 * injects into its dev server and new terminals. They are edited as a list
 * and saved together; names follow the same rule main enforces.
 */
import { PlusIcon, Trash2Icon } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@renderer/components/ui/button'
import { Input } from '@renderer/components/ui/input'
import { useProjectEnvStore } from '@renderer/projectEnvStore'
import {
  checkOverridesDraft,
  draftToOverrides,
  envActionKey,
  isOverridesDraftDirty,
  overridesToDraft,
  type OverrideDraftRow,
  type ProjectEnvState
} from '@renderer/projectEnvStore.logic'
import type { ProjectEnvEntry } from '@shared/contracts/projectEnv'

const NO_OVERRIDES: readonly ProjectEnvEntry[] = []

let overrideIds = 0
/** Keys draft rows, so a row keeps its inputs while its name is typed. */
function createOverrideId(): string {
  overrideIds += 1
  return `override-${overrideIds}`
}

export function EnvOverridesPanel({
  projectId,
  entry
}: {
  projectId: string
  entry: ProjectEnvState
}): React.JSX.Element {
  const setOverrides = useProjectEnvStore((state) => state.setOverrides)
  const saved = entry.snapshot?.overrides ?? NO_OVERRIDES
  const [rows, setRows] = useState<OverrideDraftRow[]>(() =>
    overridesToDraft(saved, createOverrideId)
  )
  const [draftBase, setDraftBase] = useState(saved)
  // A save, or a change from another window, replaces a draft left unchanged.
  if (draftBase !== saved) {
    setDraftBase(saved)
    if (!isOverridesDraftDirty(rows, draftBase)) setRows(overridesToDraft(saved, createOverrideId))
  }
  const dirty = isOverridesDraftDirty(rows, saved)
  const check = checkOverridesDraft(rows)
  const actionKey = envActionKey({ type: 'overrides' })
  const pending = entry.pending.includes(actionKey)
  const failure = entry.errors[actionKey]

  const update = (id: string, change: Partial<Pick<OverrideDraftRow, 'key' | 'value'>>): void => {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...change } : row)))
  }

  const save = (): void => {
    if (!check.valid) return
    void setOverrides(projectId, draftToOverrides(rows)).catch(() => {
      // Shown below from the store's error state.
    })
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-muted-foreground text-xs">
        Injected into this project&apos;s dev server and new terminals, over the same names in its
        .env files.
      </p>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-xs">No overrides.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((row, index) => {
            const problems = check.rows[row.id]
            return (
              <li key={row.id} className="flex flex-col gap-1">
                <div className="flex items-center gap-2">
                  <Input
                    size="sm"
                    className="w-2/5 shrink-0 font-mono"
                    aria-label={`Name of override ${index + 1}`}
                    placeholder="NAME"
                    aria-invalid={problems?.key ? true : undefined}
                    value={row.key}
                    onChange={(event) => update(row.id, { key: event.target.value })}
                  />
                  <Input
                    size="sm"
                    className="min-w-0 flex-1 font-mono"
                    aria-label={`Value of override ${index + 1}`}
                    placeholder="value"
                    aria-invalid={problems?.value ? true : undefined}
                    value={row.value}
                    onChange={(event) => update(row.id, { value: event.target.value })}
                  />
                  <Button
                    size="icon-xs"
                    variant="ghost-destructive"
                    aria-label={`Remove override ${row.key || index + 1}`}
                    onClick={() =>
                      setRows((current) => current.filter((item) => item.id !== row.id))
                    }
                  >
                    <Trash2Icon />
                  </Button>
                </div>
                {[problems?.key, problems?.value].map((message, at) =>
                  message ? (
                    <p key={at} className="text-destructive-foreground text-xs">
                      {message}
                    </p>
                  ) : null
                )}
              </li>
            )
          })}
        </ul>
      )}
      {check.list ? <p className="text-destructive-foreground text-xs">{check.list}</p> : null}
      {failure ? <p className="text-destructive-foreground text-xs">{failure}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            setRows((current) => [...current, { id: createOverrideId(), key: '', value: '' }])
          }
        >
          <PlusIcon className="size-3.5" />
          Add override
        </Button>
        <Button size="sm" disabled={!dirty || !check.valid || pending} onClick={save}>
          Save
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={!dirty || pending}
          onClick={() => setRows(overridesToDraft(saved, createOverrideId))}
        >
          Discard
        </Button>
      </div>
    </div>
  )
}
