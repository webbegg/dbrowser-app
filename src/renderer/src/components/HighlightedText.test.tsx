import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { HighlightedText } from './HighlightedText'

const textContent = (html: string): string => html.replace(/<[^>]*>/g, '')

describe('HighlightedText', () => {
  it('emphasizes matched characters and keeps the plain text intact', () => {
    const html = renderToStaticMarkup(
      <HighlightedText text="dbrowser-app" positions={[0, 1, 9, 10, 11]} />
    )
    expect(textContent(html)).toBe('dbrowser-app')
    const matched = [...html.matchAll(/data-matched="true"[^>]*>([^<]*)</g)].map((m) => m[1])
    expect(matched).toEqual(['db', 'app'])
  })

  it('renders plain text without positions', () => {
    expect(renderToStaticMarkup(<HighlightedText text="Downloads" />)).toBe('Downloads')
    expect(renderToStaticMarkup(<HighlightedText text="Downloads" positions={[]} />)).toBe(
      'Downloads'
    )
  })
})
