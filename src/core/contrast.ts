import { parseColor, rgbaAt, type Palette } from './colors'

export type Lab = readonly [lightness: number, a: number, b: number]

/**
 * A color in CIELAB, where the distance between two colors roughly matches how different
 * they look. sRGB to XYZ: IEC 61966-2-1:1999. XYZ to L*a*b* with the D65 white point:
 * CIE 15:2004, Colorimetry, 3rd ed., section 8.2.1.
 */
export function lab(rgb: readonly number[]): Lab {
  const [r, g, b] = rgb.slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number]
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116)
  const [x, y, z] = [f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047), f(0.2126 * r + 0.7152 * g + 0.0722 * b), f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883)]
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}

/** The color difference of 1976 (delta E*ab), the straight distance between two colors in CIELAB: CIE 15:2004, section 8.2.1.3. */
export const distance = (a: Lab, b: Lab): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

/**
 * Below this, a thin line of one color is hard to make out on an area of the other. It is
 * Hookline's own choice, and a cautious one: the warning outlines also have a dark edge.
 */
export const CLASH = 15
const SAMPLES = 240

/**
 * The stretches of values whose color in this palette is nearly the color of an outline, so
 * that the outline is hard to see there. For a palette of kinds, each kind is a stretch of
 * its own. Values that are not drawn cannot clash. A stretch can be a single value: one
 * kind, a very narrow band, or the one color that is left when the lowest value shown is
 * at or above the last point. It never runs backwards.
 */
export function clashes(outline: string, palette: Palette): { from: number; to: number }[] {
  const line = lab(parseColor(outline))
  const near = (value: number) => {
    const color = rgbaAt(palette, value)
    return color[3] >= 128 && distance(line, lab(color)) < CLASH
  }
  const { stops } = palette
  if (palette.kinds) return stops.filter(([v]) => near(v)).map(([v]) => ({ from: v, to: v }))
  const low = Math.max(stops[0]![0], palette.hideBelow ?? -Infinity)
  const high = stops.at(-1)![0]
  // From the last point up there is one color, and it is the only one drawn.
  if (low >= high) return near(low) ? [{ from: low, to: low }] : []
  // Evenly spread values, and every point as well: a narrow band or a step begins at one.
  const values = Array.from({ length: SAMPLES + 1 }, (_, i) => low + ((high - low) * i) / SAMPLES)
  for (const [v] of stops) if (v > low && v < high) values.push(v)
  values.sort((a, b) => a - b)
  const found: { from: number; to: number }[] = []
  let open: number | null = null
  let last = low
  for (const value of values) {
    if (near(value)) open ??= value
    else if (open !== null) {
      found.push({ from: open, to: last })
      open = null
    }
    last = value
  }
  if (open !== null) found.push({ from: open, to: high })
  return found
}
