// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
/**
 * The browser's entries in the project titlebar's "…" menu: zoom in, zoom
 * out, reset zoom (with the current level), DevTools and "Copy screenshot"
 * (the page as a PNG on the clipboard), labelled with their shortcuts (those
 * work while the browser has focus). The zoom entries keep
 * the menu open so the level can be stepped. Disabled until the project's
 * page is registered.
 *
 * Upstream: the zoom row and "Open DevTools" of t3code's `PreviewMoreMenu`
 * (`apps/web/src/components/preview/PreviewMoreMenu.tsx`), as plain items.
 */
import { CameraIcon, CodeXmlIcon, RotateCcwIcon, ZoomInIcon, ZoomOutIcon } from 'lucide-react'

import {
  DEFAULT_RESOLVED_KEYBINDINGS,
  shortcutLabelForCommand,
  type KeybindingCommand
} from '@shared/keybindings'
import { MenuItem, MenuShortcut } from '@renderer/components/ui/menu'
import { previewZoomPercent } from '@renderer/previewStore.logic'
import { useProjectBrowser } from './useProjectBrowser'

function browserShortcutLabel(command: KeybindingCommand): string | null {
  return shortcutLabelForCommand(DEFAULT_RESOLVED_KEYBINDINGS, command, {
    context: { previewFocus: true }
  })
}

function ShortcutLabel({ command }: { command: KeybindingCommand }): React.JSX.Element | null {
  const label = browserShortcutLabel(command)
  return label ? <MenuShortcut className="ms-2">{label}</MenuShortcut> : null
}

export function BrowserMenuItems({ projectId }: { projectId: string }): React.JSX.Element {
  const browser = useProjectBrowser(projectId)
  const disabled = !browser.state.attached
  return (
    <>
      <MenuItem closeOnClick={false} disabled={disabled} onClick={browser.zoomIn}>
        <ZoomInIcon />
        Zoom in
        <span className="ms-auto" />
        <ShortcutLabel command="preview.zoomIn" />
      </MenuItem>
      <MenuItem closeOnClick={false} disabled={disabled} onClick={browser.zoomOut}>
        <ZoomOutIcon />
        Zoom out
        <span className="ms-auto" />
        <ShortcutLabel command="preview.zoomOut" />
      </MenuItem>
      <MenuItem closeOnClick={false} disabled={disabled} onClick={browser.resetZoom}>
        <RotateCcwIcon />
        Reset zoom
        <span className="ms-auto text-muted-foreground text-xs tabular-nums">
          {previewZoomPercent(browser.state.zoomFactor)}
        </span>
        <ShortcutLabel command="preview.resetZoom" />
      </MenuItem>
      <MenuItem disabled={disabled} onClick={browser.openDevTools}>
        <CodeXmlIcon />
        Open DevTools
        <span className="ms-auto" />
        <ShortcutLabel command="preview.devtools" />
      </MenuItem>
      <MenuItem disabled={disabled} onClick={browser.copyScreenshot}>
        <CameraIcon />
        Copy screenshot
      </MenuItem>
    </>
  )
}
