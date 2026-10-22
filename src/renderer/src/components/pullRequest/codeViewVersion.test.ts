// @vitest-environment jsdom
import { CodeView, parsePatchFiles } from '@pierre/diffs'
import { describe, expect, it } from 'vitest'

const PATCH = `diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1,2 +1,2 @@
-one
+uno
 two
`

function collapsedOf(view: unknown, id: string): unknown {
  return (view as { idToItem: Map<string, { item: { collapsed?: boolean } }> }).idToItem.get(id)
    ?.item.collapsed
}

describe('@pierre/diffs 1.5.2 CodeView version gate', () => {
  const fileDiff = parsePatchFiles(PATCH)[0]!.files[0]!
  it('ignores a fold change on a reused item when version is undefined (baseline items)', () => {
    const view = new CodeView()
    view.setItems([{ id: 'a', type: 'diff', fileDiff, collapsed: false }])
    view.setItems([{ id: 'a', type: 'diff', fileDiff, collapsed: true }])
    expect(collapsedOf(view, 'a')).toBe(false)
  })
  it('applies it when the version changes (head items)', () => {
    const view = new CodeView()
    view.setItems([{ id: 'a', type: 'diff', fileDiff, collapsed: false, version: 10 }])
    view.setItems([{ id: 'a', type: 'diff', fileDiff, collapsed: true, version: 11 }])
    expect(collapsedOf(view, 'a')).toBe(true)
  })
  it('keeps the old fileDiff of a reused item when only the fileDiff changes and the version does not', () => {
    const next = parsePatchFiles(PATCH.replace('+uno', '+eins'))[0]!.files[0]!
    const view = new CodeView()
    view.setItems([{ id: 'a', type: 'diff', fileDiff, version: 4 }])
    view.setItems([{ id: 'a', type: 'diff', fileDiff: next, version: 4 }])
    const held = (
      view as unknown as { idToItem: Map<string, { item: { fileDiff: unknown } }> }
    ).idToItem.get('a')!.item.fileDiff
    expect(held).toBe(fileDiff)
  })
})
