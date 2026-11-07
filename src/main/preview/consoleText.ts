/**
 * Cleans `%c` styling out of a guest console message. Electron's
 * `console-message` gives the format string and the arguments joined by
 * spaces, unformatted: `console.log('%cHi', 'color: red')` arrives as
 * `"%cHi color: red"`, so the CSS arguments cannot be told apart exactly.
 * This is a conservative heuristic: only a message containing `%c` is
 * touched; its `%c` markers go, and so do declarations of common CSS
 * properties (`color`, `font-*`, `background*`, `padding*`, …), each up to
 * its `;`, or else its run of lengths, colors and functions, or else one
 * word. Other `%s`/`%d` directives are left as Electron reports them.
 */

const CSS_PROPERTY =
  '(?:color|background(?:-[a-z]+)*|font(?:-[a-z]+)*|padding(?:-[a-z]+)*|margin(?:-[a-z]+)*' +
  '|border(?:-[a-z]+)*|outline(?:-[a-z]+)*|text-[a-z]+(?:-[a-z]+)*|line-height|letter-spacing' +
  '|white-space|display|width|height|opacity|box-shadow)'

/** A value token that is clearly CSS: a number with its unit, a hex color, or a function. */
const CSS_VALUE_TOKEN = '(?:-?\\d[\\w.%]*|#[0-9a-fA-F]{3,8}|[a-z-]+\\([^)]*\\))'

const CSS_DECLARATION = new RegExp(
  `(?<=^|\\s)${CSS_PROPERTY}[ \\t]*:[ \\t]*` +
    `(?:[^;:\\n]*;|${CSS_VALUE_TOKEN}(?:[ \\t]+${CSS_VALUE_TOKEN})*|[^\\s;]+)`,
  'g'
)

export function cleanConsoleStyling(text: string): string {
  if (!text.includes('%c')) return text
  return (
    text
      .replaceAll('%c', '')
      .replace(CSS_DECLARATION, '')
      // The gaps left behind, but not a line's own indentation.
      .replace(/(?<=\S)[ \t]{2,}/g, ' ')
      .replace(/[ \t]+\n/g, '\n')
      .trim()
  )
}
