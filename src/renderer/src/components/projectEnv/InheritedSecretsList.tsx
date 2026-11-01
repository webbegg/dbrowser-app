/**
 * The global secrets a project inherits, set in Settings: keys only, read-only,
 * each marked when the project defines the same key itself (an override or a
 * secret, which wins). Nothing is shown when the project inherits none.
 */
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import type { InheritedEnvKey } from '@shared/contracts/projectEnv'

export function InheritedSecretsList({
  keys,
  onOpenSettings
}: {
  keys: readonly InheritedEnvKey[]
  /** Opens the Settings group where global secrets are edited. */
  onOpenSettings: () => void
}): React.JSX.Element | null {
  if (keys.length === 0) return null

  return (
    <section aria-labelledby="inherited-secrets-heading" className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 id="inherited-secrets-heading" className="font-medium text-foreground text-xs">
          Inherited global secrets
        </h3>
        <Button size="xs" variant="link" onClick={onOpenSettings}>
          Edit in Settings
        </Button>
      </div>
      <p className="text-muted-foreground text-xs">
        New terminals and the dev server get these from Settings. An override or a secret with the
        same key wins.
      </p>
      <ul className="flex flex-col divide-y divide-border">
        {keys.map(({ key, overridden }) => (
          <li key={key} className="flex items-center gap-2 py-1.5">
            <span
              data-inherited-key
              className="min-w-0 flex-1 truncate font-mono text-foreground text-xs"
              title={key}
            >
              {key}
            </span>
            {overridden ? (
              <Badge size="sm" variant="outline" title="The project defines this key itself">
                Overridden
              </Badge>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  )
}
