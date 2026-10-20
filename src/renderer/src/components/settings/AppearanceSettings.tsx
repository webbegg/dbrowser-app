/**
 * Appearance controls: the light/dark/system mode and the built-in theme.
 */
import { MonitorIcon, MoonIcon, SunIcon } from 'lucide-react'

import type { BuiltInThemeId } from '@shared/theme/themePalettes'
import { useTheme } from '@renderer/hooks/useTheme'
import type { ThemePreferenceMode } from '@renderer/lib/themePalette'
import { Toggle, ToggleGroup } from '../ui/toggle-group'
import { SettingsGroup } from './SettingsGroup'

export function ThemeSwitcher(): React.JSX.Element {
  const { appearanceMode, setAppearanceMode, theme, setTheme, themes } = useTheme()

  return (
    <div className="flex flex-wrap items-center gap-3">
      <ToggleGroup
        aria-label="Appearance"
        value={[appearanceMode]}
        onValueChange={(next) => {
          const [mode] = next as ThemePreferenceMode[]
          if (mode) setAppearanceMode(mode)
        }}
      >
        <Toggle value="system" aria-label="System">
          <MonitorIcon /> System
        </Toggle>
        <Toggle value="light" aria-label="Light">
          <SunIcon /> Light
        </Toggle>
        <Toggle value="dark" aria-label="Dark">
          <MoonIcon /> Dark
        </Toggle>
      </ToggleGroup>
      <ToggleGroup
        aria-label="Theme"
        value={[theme]}
        onValueChange={(next) => {
          const [id] = next as BuiltInThemeId[]
          if (id) setTheme(id)
        }}
      >
        {themes.map((definition) => (
          <Toggle key={definition.id} value={definition.id}>
            {definition.label}
          </Toggle>
        ))}
      </ToggleGroup>
    </div>
  )
}

export function AppearanceSettings(): React.JSX.Element {
  return (
    <SettingsGroup>
      <div className="flex flex-col gap-3 px-4 py-3" data-slot="settings-row">
        <div className="flex flex-col gap-0.5">
          <span className="text-sm font-medium">Theme</span>
          <span className="text-xs text-muted-foreground">
            Follow the system appearance or pick light or dark, then choose a palette.
          </span>
        </div>
        <ThemeSwitcher />
      </div>
    </SettingsGroup>
  )
}
