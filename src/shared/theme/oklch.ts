/**
 * Minimal OKLCH -> sRGB hex conversion for places that cannot use CSS colors,
 * such as Electron's `BrowserWindow.backgroundColor`.
 *
 * Uses Björn Ottosson's OKLab -> linear sRGB matrices and the sRGB transfer
 * function. Out-of-gamut channels are clamped (no perceptual gamut mapping),
 * which is exact for the opaque, in-gamut canvas colors of the built-in themes.
 */

export interface OklchColor {
  /** Lightness, 0..1. */
  l: number
  /** Chroma, >= 0. */
  c: number
  /** Hue in degrees. */
  h: number
}

const NUMBER = '[+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?'
const OKLCH_PATTERN = new RegExp(
  `^oklch\\(\\s*(${NUMBER})(%?)\\s+(${NUMBER})\\s+(${NUMBER})(?:deg)?\\s*\\)$`,
  'i'
)

export function parseOklch(value: string): OklchColor | null {
  const match = OKLCH_PATTERN.exec(value.trim())
  if (!match) return null
  const [, lightness, percent, chroma, hue] = match
  const l = Number(lightness) / (percent ? 100 : 1)
  const c = Number(chroma)
  const h = Number(hue)
  if (![l, c, h].every(Number.isFinite)) return null
  return { l, c, h }
}

function linearToSrgb(channel: number): number {
  const clamped = Math.min(1, Math.max(0, channel))
  return clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055
}

export function oklchToLinearSrgb({ l: lightness, c, h }: OklchColor): [number, number, number] {
  const hueRadians = (h * Math.PI) / 180
  const a = c * Math.cos(hueRadians)
  const b = c * Math.sin(hueRadians)

  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3

  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  ]
}

/** Converts an `oklch(L C H)` literal to `#rrggbb`, or returns null when it cannot be parsed. */
export function oklchToHex(value: string): string | null {
  const color = parseOklch(value)
  if (!color) return null
  return `#${oklchToLinearSrgb(color)
    .map((channel) =>
      Math.round(linearToSrgb(channel) * 255)
        .toString(16)
        .padStart(2, '0')
    )
    .join('')}`
}
