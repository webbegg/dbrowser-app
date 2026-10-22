// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import type { FileDiffMetadata } from '@pierre/diffs'
import { describe, expect, it } from 'vitest'

import { orderByImports, orderDiffFiles } from './pullRequestFileOrder.logic'

/** Only the path and the patch's own lines matter here; the viewer fills the rest in. */
function file(name: string, additionLines: ReadonlyArray<string> = []): FileDiffMetadata {
  return { name, hunks: [], additionLines, deletionLines: [] } as unknown as FileDiffMetadata
}

function order(files: ReadonlyArray<FileDiffMetadata>): Array<string> {
  return orderDiffFiles(files).map((entry) => entry.name)
}

describe('orderDiffFiles', () => {
  it('places source before tests and generated files across path conventions', () => {
    const source = ['src/app.ts', 'src/dist.ts', 'src/testing.ts']
    const tests = [
      'src/__tests__/app.ts',
      'src/app.spec.tsx',
      'src/app.test.ts',
      'test/app.ts',
      'tests/helpers/app.ts'
    ]
    const generated = [
      'apps/web/package-lock.json',
      'dist/app.js',
      'packages/core/vendor/lib.js',
      'pnpm-lock.yaml',
      'public/app.min.js',
      'src/__snapshots__/app.ts',
      'src/api.generated.ts',
      'src/app.test.ts.snap'
    ]
    expect(
      order([...generated, ...tests, ...source].toReversed().map((path) => file(path)))
    ).toEqual([...source, ...tests, ...generated])
  })

  it('answers an empty diff with an empty order', () => {
    expect(order([])).toEqual([])
  })

  it('puts a dependency before what imports it', () => {
    expect(order([file('src/a.ts', ['import { b } from "./b";']), file('src/b.ts')])).toEqual([
      'src/b.ts',
      'src/a.ts'
    ])
  })

  it('follows a chain the whole way down', () => {
    expect(
      order([
        file('src/a.ts', ['import { b } from "./b";']),
        file('src/b.ts', ['import { c } from "./c";']),
        file('src/c.ts')
      ])
    ).toEqual(['src/c.ts', 'src/b.ts', 'src/a.ts'])
  })

  it("resolves a specifier that climbs out of the importer's directory", () => {
    expect(
      order([file('src/ui/a.ts', ['import { b } from "../lib/b";']), file('src/lib/b.ts')])
    ).toEqual(['src/lib/b.ts', 'src/ui/a.ts'])
  })

  it("resolves a directory specifier to that directory's index file", () => {
    expect(
      order([file('src/a.ts', ['import { b } from "./lib";']), file('src/lib/index.ts')])
    ).toEqual(['src/lib/index.ts', 'src/a.ts'])
  })

  it("falls back to the specifier's last segment when the path does not line up", () => {
    // An aliased import (`~/lib/b`) resolves to nothing on disk here, but the diff has only one
    // file that could be meant.
    expect(order([file('src/a.ts', ['import { b } from "~/lib/b";']), file('lib/b.ts')])).toEqual([
      'lib/b.ts',
      'src/a.ts'
    ])
  })

  it('ignores an ambiguous last segment rather than guessing', () => {
    expect(
      order([
        file('src/a.ts', ['import { b } from "~/somewhere/b";']),
        file('one/b.ts'),
        file('two/b.ts')
      ])
    ).toEqual(['one/b.ts', 'src/a.ts', 'two/b.ts'])
  })

  it('resolves a specifier naming an extension, including the .js beside a .ts', () => {
    expect(order([file('src/a.ts', ['import { b } from "./b.js";']), file('src/b.ts')])).toEqual([
      'src/b.ts',
      'src/a.ts'
    ])
  })

  it('reads require and bare imports too', () => {
    expect(
      order([
        file('src/a.ts', ['const b = require("./b");', 'import "./c";']),
        file('src/b.ts'),
        file('src/c.ts')
      ])
    ).toEqual(['src/b.ts', 'src/c.ts', 'src/a.ts'])
  })

  it('falls back to path order inside a cycle', () => {
    expect(
      order([
        file('src/b.ts', ['import { a } from "./a";']),
        file('src/a.ts', ['import { b } from "./b";'])
      ])
    ).toEqual(['src/a.ts', 'src/b.ts'])
  })

  it('clusters unrelated files by path', () => {
    expect(order([file('src/ui/b.ts'), file('src/lib/z.ts'), file('src/lib/a.ts')])).toEqual([
      'src/lib/a.ts',
      'src/lib/z.ts',
      'src/ui/b.ts'
    ])
  })

  it('keeps the tiers apart and orders tests by the source they cover', () => {
    expect(
      order([
        file('pnpm-lock.yaml'),
        file('src/a.test.ts'),
        file('src/__tests__/b.ts'),
        file('src/a.ts', ['import { b } from "./b";']),
        file('src/b.ts'),
        file('dist/a.js')
      ])
    ).toEqual([
      'src/b.ts',
      'src/a.ts',
      'src/__tests__/b.ts',
      'src/a.test.ts',
      'dist/a.js',
      'pnpm-lock.yaml'
    ])
  })

  it('puts a test with no source in the diff after the ones that have theirs', () => {
    expect(order([file('src/orphan.spec.ts'), file('src/a.test.ts'), file('src/a.ts')])).toEqual([
      'src/a.ts',
      'src/a.test.ts',
      'src/orphan.spec.ts'
    ])
  })

  it('orders the same diff the same way whatever order it arrives in', () => {
    const files = [
      file('src/a.ts', ['import { b } from "./b";']),
      file('src/b.ts'),
      file('src/c.ts'),
      file('src/a.test.ts'),
      file('yarn.lock')
    ]
    expect(order(files)).toEqual(order(files.toReversed()))
  })
})

/** The first, quadratic form of `orderByImports`, kept as the reference the fast one must match. */
function referenceOrderByImports(
  paths: ReadonlyArray<string>,
  imports: ReadonlyMap<string, ReadonlySet<string>>
): Array<string> {
  const remaining = new Set(paths)
  const ordered: Array<string> = []
  const sorted = [...paths].sort((left, right) => left.localeCompare(right))
  while (remaining.size > 0) {
    const candidates = sorted.filter((path) => remaining.has(path))
    const next =
      candidates.find((path) =>
        [...(imports.get(path) ?? [])].every((dependency) => !remaining.has(dependency))
      ) ?? candidates[0]!
    remaining.delete(next)
    ordered.push(next)
  }
  return ordered
}

/** A small deterministic generator, so a failing graph can be replayed. */
function random(seed: number): () => number {
  let state = seed
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648
    return state / 2_147_483_648
  }
}

describe('orderByImports', () => {
  it('matches the reference order on random graphs, cycles and missing paths included', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const next = random(seed)
      const size = 1 + Math.floor(next() * 40)
      const paths = Array.from(
        { length: size },
        (_, index) => `src/${(index * 7919) % 97}-${index}.ts`
      )
      const imports = new Map<string, ReadonlySet<string>>()
      for (const path of paths) {
        const targets = new Set<string>()
        const count = Math.floor(next() * 4)
        for (let edge = 0; edge < count; edge += 1) {
          // Now and then a dependency that is not one of the paths, which counts as met.
          targets.add(next() < 0.1 ? 'elsewhere.ts' : paths[Math.floor(next() * size)]!)
        }
        targets.delete(path)
        imports.set(path, targets)
      }
      expect(orderByImports(paths, imports), `seed ${seed}`).toEqual(
        referenceOrderByImports(paths, imports)
      )
    }
  })

  it('looks up each file’s imports a bounded number of times, however long the chain', () => {
    const paths = Array.from({ length: 3000 }, (_, index) => `m${String(index).padStart(4, '0')}`)
    let lookups = 0
    const imports = new (class extends Map<string, ReadonlySet<string>> {
      override get(key: string): ReadonlySet<string> | undefined {
        lookups += 1
        return super.get(key)
      }
    })(
      paths.map((path, index) => [
        path,
        new Set(index + 1 < paths.length ? [paths[index + 1]!] : [])
      ])
    )
    expect(orderByImports(paths, imports)).toEqual(paths.toReversed())
    // The quadratic form looked them up about n²/2 times (4.5 million here).
    expect(lookups).toBeLessThanOrEqual(2 * paths.length)
  })

  it('orders 3000 changed files that import one another in a chain within a time bound', () => {
    // Each file imports the one after it, so only the last is ever ready: the worst case for a
    // scan from the lowest path on every step.
    const paths = Array.from(
      { length: 3000 },
      (_, index) => `src/m${String(index).padStart(4, '0')}.ts`
    )
    const files = paths.map((path, index) =>
      file(
        path,
        index + 1 < paths.length
          ? [`import { x } from './m${String(index + 1).padStart(4, '0')}'`]
          : []
      )
    )
    const started = performance.now()
    const ordered = order(files)
    const elapsed = performance.now() - started
    expect(ordered).toEqual(paths.toReversed())
    // A loose guard on a shared machine; the lookup count above is what proves the order is near-linear.
    expect(elapsed).toBeLessThan(1_500)
  })
})
