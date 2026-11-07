/**
 * Cleans `%c` styling out of guest console messages. Electron's
 * `console-message` gives the format string and the arguments joined by
 * spaces, unformatted: `console.log('%cHi', 'color: red')` arrives as
 * `"%cHi color: red"`, so the CSS arguments cannot be told apart exactly and
 * this is a conservative heuristic. A page controls the text and the main
 * process cleans it synchronously, so every pattern is bounded (linear time)
 * and only the start of a huge message is cleaned.
 */
import { DEFAULT_CONSOLE_TEXT_LENGTH } from './consoleBuffer'

/** How much of a message is cleaned; the buffer keeps less than this anyway. */
const MAX_CLEANED_LENGTH = 2 * DEFAULT_CONSOLE_TEXT_LENGTH

const CSS_PROPERTY =
  '(?:color|background(?:-[a-z]+)*|font(?:-[a-z]+)*|padding(?:-[a-z]+)*|margin(?:-[a-z]+)*' +
  '|border(?:-[a-z]+)*|outline(?:-[a-z]+)*|text-[a-z]+(?:-[a-z]+)*|line-height|letter-spacing' +
  '|white-space|display|width|height|opacity|box-shadow)'

/** A value token that is clearly CSS: a number with its unit, a hex color, or a function. */
const CSS_VALUE_TOKEN = '(?:-?\\d[\\w.%]{0,32}|#[0-9a-fA-F]{3,8}|[a-z-]{1,32}\\([^()\\n]{0,200}\\))'

/**
 * One declaration of a common property, at the start or after whitespace. Its
 * value is, in order of preference: everything up to its `;` (stopping at a
 * `:`, which would start the next declaration, or at a line end); else a run
 * of `CSS_VALUE_TOKEN`s (`padding: 2px 4px`); else a single word (`bold`).
 */
const CSS_DECLARATION = new RegExp(
  `(?<=^|\\s)${CSS_PROPERTY}[ \\t]*:[ \\t]*` +
    `(?:[^;:\\n]{0,200};|${CSS_VALUE_TOKEN}(?:[ \\t]+${CSS_VALUE_TOKEN})*|[^\\s;]{1,200})`,
  'g'
)

/**
 * The message without its `%c` markers and CSS arguments. A message without
 * `%c` is returned untouched; past `MAX_CLEANED_LENGTH` the rest is kept as
 * logged. `%s`/`%d` directives stay as Electron reports them.
 */
export function cleanConsoleStyling(text: string): string {
  if (!text.includes('%c')) return text
  const head = text.slice(0, MAX_CLEANED_LENGTH)
  const cleaned = head
    .replaceAll('%c', '')
    .replace(CSS_DECLARATION, '')
    // The gaps left behind, but not a line's own indentation.
    .replace(/(?<=\S)[ \t]{2,}/g, ' ')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim()
  return cleaned + text.slice(MAX_CLEANED_LENGTH)
}
