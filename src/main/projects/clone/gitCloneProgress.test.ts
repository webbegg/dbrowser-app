// Adapted from t3code (https://github.com/pingdotgg/t3code), Copyright (c) 2026 T3 Tools Inc. MIT License — see LICENSES/t3code-MIT.txt.
import { describe, expect, it } from 'vitest'

import { parseGitCloneProgressLine } from './gitCloneProgress'

describe('parseGitCloneProgressLine', () => {
  it('maps git stderr counters to clone stages', () => {
    // The progress sequence upstream's clone service test feeds through.
    const lines = [
      "Cloning into 'app'...",
      'remote: Enumerating objects: 10, done.',
      'Receiving objects:  40% (4/10), 1.00 MiB | 2.00 MiB/s',
      'Receiving objects: 100% (10/10), 2.50 MiB | 2.00 MiB/s, done.',
      'fatal: early EOF'
    ]
    expect(lines.map(parseGitCloneProgressLine).filter((line) => line !== null)).toEqual([
      { stage: 'counting', percent: null, detail: null },
      { stage: 'receiving', percent: 40, detail: '1.00 MiB | 2.00 MiB/s' },
      { stage: 'receiving', percent: 100, detail: '2.50 MiB | 2.00 MiB/s' }
    ])
  })

  it('reads every stage git reports', () => {
    expect(parseGitCloneProgressLine('remote: Counting objects:  50% (5/10)')).toEqual({
      stage: 'counting',
      percent: 50,
      detail: null
    })
    expect(parseGitCloneProgressLine('remote: Compressing objects: 100% (8/8), done.')).toEqual({
      stage: 'counting',
      percent: 100,
      detail: null
    })
    expect(parseGitCloneProgressLine('Resolving deltas:  12% (3/25)')).toEqual({
      stage: 'resolving',
      percent: 12,
      detail: null
    })
    expect(parseGitCloneProgressLine('Updating files:  99% (99/100)')?.stage).toBe('checkout')
    expect(parseGitCloneProgressLine('Checking out files: 100% (4/4), done.')).toEqual({
      stage: 'checkout',
      percent: 100,
      detail: null
    })
  })

  it('leaves hints, warnings and errors for the error surface', () => {
    expect(parseGitCloneProgressLine("Cloning into 'app'...")).toBeNull()
    expect(
      parseGitCloneProgressLine('warning: You appear to have cloned an empty repository.')
    ).toBeNull()
    expect(parseGitCloneProgressLine('fatal: repository not found')).toBeNull()
    expect(parseGitCloneProgressLine('')).toBeNull()
  })
})
