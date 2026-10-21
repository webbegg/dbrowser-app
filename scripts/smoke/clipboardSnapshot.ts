/**
 * Saves and restores the system clipboard around a smoke that writes to it.
 *
 * Electron 44's `clipboard.read()` returns items whose `getType` reads the
 * platform clipboard when called, so keeping the items is not a copy: they
 * would return the smoke's own content afterwards. This reads every kept
 * type into a `Blob` up front and writes new `ClipboardItem`s back.
 *
 * Only plain text, HTML and PNG images are restored; other formats (files,
 * RTF, app-private types) are lost, and the smokes say so in their headers.
 * An empty clipboard is restored by clearing it.
 */
import { ClipboardItem, clipboard } from 'electron'

const KEPT_TYPES = ['text/plain', 'text/html', 'image/png']

export interface ClipboardSnapshot {
  /** The saved plain text, or `null` when there was none. */
  readonly text: string | null
  /** Writes the saved content back (or clears the clipboard); never rejects. */
  restore(): Promise<void>
}

export async function saveClipboard(): Promise<ClipboardSnapshot> {
  const saved: Array<Record<string, Blob>> = []
  let text: string | null = null
  for (const item of await clipboard.read().catch(() => [])) {
    const kept: Record<string, Blob> = {}
    for (const type of item.types.filter((candidate) => KEPT_TYPES.includes(candidate))) {
      const blob = await (item.getType(type) as Promise<Blob>).catch(() => null)
      if (blob === null) continue
      kept[type] = blob
      if (type === 'text/plain' && text === null) text = await blob.text()
    }
    if (Object.keys(kept).length > 0) saved.push(kept)
  }
  return {
    text,
    restore: async () => {
      try {
        if (saved.length === 0) clipboard.clear()
        else await clipboard.write(saved.map((kept) => new ClipboardItem(kept)))
      } catch (cause) {
        console.warn('Could not restore the clipboard.', cause)
      }
    }
  }
}
