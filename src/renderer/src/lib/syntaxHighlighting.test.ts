import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

import { getSharedHighlighter, preloadHighlighter } from '@pierre/diffs'
import { describe, expect, it } from 'vitest'

import { WINDOW_HIGHLIGHTER } from './syntaxHighlighting'

/** The folder of the package `name` as Node finds it from `from`: the nearest `node_modules` up. */
function packageFrom(from: string, name: string): string {
  for (let directory = from; ; directory = dirname(directory)) {
    const candidate = join(directory, 'node_modules', name)
    if (existsSync(candidate)) return realpathSync(candidate)
    if (dirname(directory) === directory) throw new Error(`${name} is not installed`)
  }
}

describe('the window highlighter', () => {
  it('runs on the pinned @shikijs/vscode-textmate, the copy the diff viewer’s shiki loads', () => {
    const diffs = packageFrom(resolve('.'), '@pierre/diffs')
    const core = packageFrom(packageFrom(diffs, 'shiki'), '@shikijs/core')
    for (const user of [
      core,
      packageFrom(packageFrom(diffs, 'shiki'), '@shikijs/engine-javascript')
    ]) {
      const textmate = packageFrom(user, '@shikijs/vscode-textmate')
      const { version } = JSON.parse(readFileSync(join(textmate, 'package.json'), 'utf8')) as {
        version: string
      }
      expect(version).toBe('10.0.2')
    }
  })

  it('tokenizes TypeScript with theme colors on the JavaScript engine, no mocks', async () => {
    await preloadHighlighter({
      themes: ['pierre-dark'],
      langs: ['typescript'],
      preferredHighlighter: WINDOW_HIGHLIGHTER
    })
    const highlighter = await getSharedHighlighter({
      themes: ['pierre-dark'],
      langs: ['typescript'],
      preferredHighlighter: WINDOW_HIGHLIGHTER
    })
    const { tokens } = highlighter.codeToTokens('const answer: number = 42 // done', {
      lang: 'typescript',
      theme: 'pierre-dark',
      // No time limit: the default half second can stop the first line early on a loaded test
      // machine while the grammar's patterns compile, leaving it as one plain token.
      tokenizeTimeLimit: 0
    })
    const line = tokens[0] ?? []
    expect(line.map((token) => token.content).join('')).toBe('const answer: number = 42 // done')
    const colorOf = (content: string): string | undefined =>
      line.find((token) => token.content.trim() === content)?.color
    for (const content of ['const', 'number', '42']) {
      expect(colorOf(content), content).toMatch(/^#[0-9a-f]{6,8}$/i)
    }
    // A keyword, a type and a number are told apart, so the grammar ran rather than plain text.
    expect(new Set([colorOf('const'), colorOf('number'), colorOf('42')]).size).toBeGreaterThan(1)
  })
})
