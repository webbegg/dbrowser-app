/**
 * Desktop client settings persisted by the main process in
 * `<userData>/settings.json`. The field names follow the upstream client
 * settings so later phases can add fields (projects, provider overrides)
 * without renaming anything.
 */
import { isThemeSource, type ThemeSource } from './ipc'

export interface ClientSettings {
  /** ISO timestamp of the finished (or skipped) welcome wizard; `null` shows it. */
  readonly onboardingCompletedAt: string | null
  /** Last appearance mode chosen in the renderer; applied before the window opens. */
  readonly appearanceMode: ThemeSource
  /**
   * The workspace (project id) active when the app last ran; relaunch reopens
   * it with nothing running. Only the active workspace service writes it.
   */
  readonly activeWorkspaceId: string | null
}

export const DEFAULT_CLIENT_SETTINGS: ClientSettings = {
  onboardingCompletedAt: null,
  // Matches the renderer's default appearance mode so a first launch paints dark.
  appearanceMode: 'dark',
  activeWorkspaceId: null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Decodes stored settings field by field; anything invalid falls back to its default. */
export function decodeClientSettings(raw: unknown): ClientSettings {
  if (!isRecord(raw)) return DEFAULT_CLIENT_SETTINGS
  const { onboardingCompletedAt, appearanceMode, activeWorkspaceId } = raw
  return {
    onboardingCompletedAt:
      typeof onboardingCompletedAt === 'string' && onboardingCompletedAt.length > 0
        ? onboardingCompletedAt
        : DEFAULT_CLIENT_SETTINGS.onboardingCompletedAt,
    appearanceMode: isThemeSource(appearanceMode)
      ? appearanceMode
      : DEFAULT_CLIENT_SETTINGS.appearanceMode,
    activeWorkspaceId:
      typeof activeWorkspaceId === 'string' && activeWorkspaceId.length > 0
        ? activeWorkspaceId
        : DEFAULT_CLIENT_SETTINGS.activeWorkspaceId
  }
}
