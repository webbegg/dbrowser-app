import { highlightSegments } from '@shared/fuzzy/fuzzyRank'

/**
 * Text with fuzzy-matched characters emphasized. Only inline spans are added,
 * so the element's text (and the row's accessible name) stays the plain text.
 */
export function HighlightedText(props: {
  readonly text: string
  /** Code point indices of the matched characters. */
  readonly positions?: ReadonlyArray<number> | undefined
}): React.JSX.Element {
  if (!props.positions || props.positions.length === 0) {
    return <>{props.text}</>
  }
  return (
    <>
      {highlightSegments(props.text, props.positions).map((segment, index) =>
        segment.matched ? (
          <span key={index} data-matched="true" className="font-medium text-foreground">
            {segment.text}
          </span>
        ) : (
          <span key={index} className="text-muted-foreground">
            {segment.text}
          </span>
        )
      )}
    </>
  )
}
