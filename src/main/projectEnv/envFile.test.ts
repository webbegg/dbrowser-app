import { describe, expect, it } from 'vitest'

import {
  EnvValueNotRepresentableError,
  encodeEnvValue,
  envFileEntries,
  normalizeEnvLineBreaks,
  parseEnvFile,
  serializeEnvFile,
  setEnvFileValue
} from './envFile'

/** A file using every shape dotenv reads, plus lines it ignores. */
const SAMPLE = [
  '# Database',
  'DB_HOST=localhost',
  'export DB_PORT = 5432   # inline comment',
  '',
  "SINGLE='it is #not a comment'",
  'DOUBLE="line1\\nline2" # after',
  'BACKTICK=`has "both" \'quotes\'`',
  'MULTI="first',
  'second"',
  'YAML: style',
  'EMPTY=',
  'not an assignment',
  '   ',
  'UNCLOSED="no end',
  'dotted.key-name=ok',
  'LAST=value'
].join('\n')

function edit(content: string, key: string, value: string | null): string {
  return serializeEnvFile(setEnvFileValue(parseEnvFile(content), key, value))
}

describe('parseEnvFile / serializeEnvFile', () => {
  it('round-trips every byte: comments, blank lines, order, quoting, export, malformed lines', () => {
    for (const content of [
      SAMPLE,
      `${SAMPLE}\n`,
      SAMPLE.replace(/\n/g, '\r\n'),
      '',
      '\n\n',
      'A=1',
      '﻿A=1\n'
    ]) {
      expect(serializeEnvFile(parseEnvFile(content))).toBe(content)
    }
  })

  it('reads the values the way dotenv does', () => {
    expect(envFileEntries(parseEnvFile(SAMPLE))).toEqual([
      { key: 'DB_HOST', value: 'localhost' },
      { key: 'DB_PORT', value: '5432' },
      { key: 'SINGLE', value: 'it is #not a comment' },
      { key: 'DOUBLE', value: 'line1\nline2' },
      { key: 'BACKTICK', value: 'has "both" \'quotes\'' },
      { key: 'MULTI', value: 'first\nsecond' },
      { key: 'YAML', value: 'style' },
      { key: 'EMPTY', value: '' },
      // An unclosed quote is part of a plain value, as in dotenv.
      { key: 'UNCLOSED', value: '"no end' },
      { key: 'dotted.key-name', value: 'ok' },
      { key: 'LAST', value: 'value' }
    ])
  })

  it('reads a CRLF multi-line value with plain newlines and keeps the last of a repeated key', () => {
    const content = 'A=1\r\nM="x\r\ny"\r\nA=2\r\n'
    expect(envFileEntries(parseEnvFile(content))).toEqual([
      { key: 'A', value: '2' },
      { key: 'M', value: 'x\ny' }
    ])
  })
})

describe('setEnvFileValue', () => {
  it('rewrites only the line of the key, keeping its export prefix, spacing and comment', () => {
    const next = edit(SAMPLE, 'DB_PORT', '6543')
    expect(next).toBe(SAMPLE.replace('export DB_PORT = 5432   #', 'export DB_PORT = 6543   #'))
  })

  it('replaces a whole multi-line value', () => {
    const next = edit(SAMPLE, 'MULTI', 'one')
    expect(next).toBe(SAMPLE.replace('MULTI="first\nsecond"', 'MULTI=one'))
  })

  it('updates the effective (last) line of a repeated key and removes every line on delete', () => {
    expect(edit('A=1\nB=2\nA=3\n', 'A', '4')).toBe('A=1\nB=2\nA=4\n')
    expect(edit('A=1\nB=2\nA=3\n', 'A', null)).toBe('B=2\n')
    expect(edit('B=2\n', 'A', null)).toBe('B=2\n')
  })

  it('appends a new key with the file line break, ending the last line first', () => {
    expect(edit('A=1\r\n', 'B', '2')).toBe('A=1\r\nB=2\r\n')
    expect(edit('A=1', 'B', '2')).toBe('A=1\nB=2\n')
    expect(edit('', 'B', '2')).toBe('B=2\n')
  })

  it('quotes values so dotenv reads them back unchanged', () => {
    const values = [
      '',
      'plain',
      ' padded ',
      'has # hash',
      "it's",
      'multi\nline',
      "multi\nline with 'single'",
      'back\\slash and \'single\' and "double"',
      '"leading quote',
      '$HOME/${PATH}'
    ]
    for (const value of values) {
      const content = edit('# head\nKEY=old # note\n', 'KEY', value)
      expect(envFileEntries(parseEnvFile(content))).toEqual([{ key: 'KEY', value }])
      expect(content.startsWith('# head\n')).toBe(true)
    }
  })

  it('writes a carriage return as the line feed dotenv reads it as', () => {
    // dotenv (as Vite uses it) turns every CRLF and lone CR into LF before parsing.
    for (const [value, read] of [
      ['one\r\ntwo', 'one\ntwo'],
      ['one\rtwo', 'one\ntwo'],
      ['trailing\r', 'trailing\n'],
      ["it's\r\nquoted", "it's\nquoted"]
    ] as const) {
      const document = setEnvFileValue(parseEnvFile('KEY=old\r\n'), 'KEY', value)
      const content = serializeEnvFile(document)
      expect(content).not.toMatch(/\r(?!\n$)/)
      expect(envFileEntries(parseEnvFile(content))).toEqual([{ key: 'KEY', value: read }])
      expect(envFileEntries(document)).toEqual([{ key: 'KEY', value: read }])
    }
    expect(normalizeEnvLineBreaks('a\r\nb\rc\n')).toBe('a\nb\nc\n')
  })

  it('refuses a value no dotenv quoting can hold, without echoing it', () => {
    const value = 'a\'b"c`d\ne'
    expect(() => encodeEnvValue(value)).toThrow(EnvValueNotRepresentableError)
    expect(() => encodeEnvValue(value)).not.toThrow(/a'b/)
  })
})
