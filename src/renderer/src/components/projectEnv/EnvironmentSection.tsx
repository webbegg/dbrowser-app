/**
 * The project page's Environment section, below the dev server control:
 * three tabs for the project's `.env*` files, the app overrides injected at
 * spawn, and the encrypted secrets. After overrides or secrets change while
 * the dev server runs, a hint offers to restart it (new terminals get the
 * change; running ones keep the environment they started with).
 *
 * The snapshot is read when the section mounts and again when the window
 * regains focus, so edits made in an editor show up.
 */
import { Tabs } from '@base-ui/react/tabs'
import { RotateCcwIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Alert, AlertAction, AlertDescription } from '@renderer/components/ui/alert'
import { Button } from '@renderer/components/ui/button'
import { Spinner } from '@renderer/components/ui/spinner'
import { toastManager } from '@renderer/components/ui/toast'
import { useDevServerStore } from '@renderer/devServerStore'
import { EMPTY_DEV_SERVER } from '@renderer/devServerStore.logic'
import { cn } from '@renderer/lib/utils'
import { useProjectEnvStore } from '@renderer/projectEnvStore'
import { EMPTY_PROJECT_ENV, shouldSuggestRestart } from '@renderer/projectEnvStore.logic'
import { isDevServerActive } from '@shared/contracts/devServer'
import { EnvFilesPanel } from './EnvFilesPanel'
import { EnvOverridesPanel } from './EnvOverridesPanel'
import { EnvSecretsPanel } from './EnvSecretsPanel'

type EnvTab = 'files' | 'overrides' | 'secrets'

const TAB_CLASS = cn(
  'h-7 rounded-md px-3 font-medium text-muted-foreground text-xs outline-none transition-colors',
  'hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring',
  'data-[active]:bg-background data-[active]:text-foreground data-[active]:shadow-xs'
)

export function EnvironmentSection({ projectId }: { projectId: string }): React.JSX.Element {
  const entry = useProjectEnvStore((state) => state.projects[projectId]) ?? EMPTY_PROJECT_ENV
  const loadProjectEnv = useProjectEnvStore((state) => state.loadProjectEnv)
  const refreshProjectEnv = useProjectEnvStore((state) => state.refreshProjectEnv)
  const devServer = useDevServerStore((state) => state.projects[projectId]) ?? EMPTY_DEV_SERVER
  const restartDevServer = useDevServerStore((state) => state.restartDevServer)
  const [tab, setTab] = useState<EnvTab>('files')
  const { snapshot, loadError } = entry

  useEffect(() => {
    void loadProjectEnv(projectId)
  }, [loadProjectEnv, projectId])

  // Edits made in an editor show up when the user comes back to the app.
  useEffect(() => {
    const onFocus = (): void => refreshProjectEnv(projectId)
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [projectId, refreshProjectEnv])

  const suggestRestart = shouldSuggestRestart({
    devServerActive: isDevServerActive(devServer.state),
    devServerRun: devServer.run,
    changedDuringRun: entry.changedDuringRun
  })

  const restart = (): void => {
    void restartDevServer(projectId).catch((cause: unknown) => {
      toastManager.add({
        type: 'error',
        title: 'Could not restart the dev server',
        description: cause instanceof Error ? cause.message : 'An error occurred.'
      })
    })
  }

  return (
    <section
      aria-labelledby={`environment-${projectId}`}
      className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4"
    >
      <h3 id={`environment-${projectId}`} className="font-medium text-foreground text-sm">
        Environment
      </h3>
      {suggestRestart ? (
        <Alert variant="info">
          <AlertDescription>
            Restart the dev server to apply changes. Terminals already open keep the environment
            they started with.
          </AlertDescription>
          <AlertAction>
            <Button
              size="sm"
              variant="outline"
              disabled={devServer.pending !== null}
              onClick={restart}
            >
              <RotateCcwIcon className="size-3.5" />
              Restart
            </Button>
          </AlertAction>
        </Alert>
      ) : null}
      {snapshot === null ? (
        loadError !== null ? (
          <div className="flex items-center gap-3">
            <p className="text-destructive-foreground text-xs">
              {`Could not read the environment: ${loadError}`}
            </p>
            <Button size="sm" variant="outline" onClick={() => void loadProjectEnv(projectId)}>
              <RotateCcwIcon className="size-3.5" />
              Retry
            </Button>
          </div>
        ) : (
          <Spinner size="sm" />
        )
      ) : (
        <Tabs.Root
          value={tab}
          onValueChange={(value) => setTab(value as EnvTab)}
          className="flex flex-col gap-3"
        >
          <Tabs.List
            aria-label="Environment sources"
            className="flex w-fit gap-0.5 rounded-lg bg-input/40 p-0.5"
          >
            <Tabs.Tab value="files" className={TAB_CLASS}>
              Files
            </Tabs.Tab>
            <Tabs.Tab value="overrides" className={TAB_CLASS}>
              Overrides
            </Tabs.Tab>
            <Tabs.Tab value="secrets" className={TAB_CLASS}>
              Secrets
            </Tabs.Tab>
          </Tabs.List>
          {/* Kept mounted so unsaved drafts survive a tab switch. Secrets are not:
              a revealed value is dropped when its tab is left. */}
          <Tabs.Panel value="files" keepMounted className="outline-none">
            <EnvFilesPanel projectId={projectId} entry={entry} />
          </Tabs.Panel>
          <Tabs.Panel value="overrides" keepMounted className="outline-none">
            <EnvOverridesPanel projectId={projectId} entry={entry} />
          </Tabs.Panel>
          <Tabs.Panel value="secrets" className="outline-none">
            <EnvSecretsPanel projectId={projectId} entry={entry} />
          </Tabs.Panel>
        </Tabs.Root>
      )}
    </section>
  )
}
