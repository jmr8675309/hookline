import { BELOW_THRESHOLD, RANGE_FOLDED, type Product } from './types'

/**
 * Physical value, then the color at that value. Colors between stops are blended. A third
 * entry is the color reached just below the next stop, where the blend should not run into
 * that stop's own color: the same color twice makes a flat band. Colors are #rrggbb, or
 * #rrggbbaa for one that lets the map show through.
 */
export type Stop = readonly [value: number, hex: string, end?: string]

export interface Palette {
  unit: string
  stops: readonly Stop[]
  /** Values under this are not drawn. They still show in the readout. */
  hideBelow?: number
  /** The values are kinds, not amounts, so colors are never blended. */
  kinds?: true
  /** Every stop's color holds up to the next stop, with no blending. */
  stepped?: true
  /** The color of range-folded gates, when it is not the usual one. */
  folded?: string
}

/** Away from every built-in palette, so a folded gate never looks like a value. */
export const FOLDED = '#8a6f86'

const REFLECTIVITY: Palette = {
  unit: 'dBZ',
  hideBelow: 5,
  stops: [
    [5, '#24414d'], [15, '#2b7078'], [25, '#38a187'], [35, '#9cc75a'], [42, '#f0cf4e'],
    [50, '#f08a35'], [57, '#dc4440'], [64, '#b82f7c'], [70, '#c986e0'], [80, '#fbf3ff'],
  ],
}
/**
 * Blue toward the radar, orange away from it. Both sides get lighter away from zero, and both
 * keep their hue to the end: were they to fade to white, the fastest wind toward the radar
 * and the fastest away from it would look alike, right where the difference matters most.
 *
 * That has a price, taken on purpose: with the hue kept, little but lightness is left to tell
 * a fast wind from a faster one on the same side. So each side climbs in even steps of
 * lightness from 10 to 60 m/s, and turns a little within its hue on the way, from royal blue
 * to sky blue and from red-orange to amber. Measured as distance in CIELAB (CIE 15:2004,
 * Colorimetry, 3rd ed., section 8.2.1): two speeds 10 m/s apart on one side are at least 12
 * apart, nearly what the fade to white gave (13 and 14), and the two sides are at least 70
 * apart at every speed from 10 m/s up, where the fade to white left 19 at the end.
 * tests/colors.test.ts holds both, so neither can be given up for the other unnoticed.
 */
const WIND: Palette = {
  unit: 'm/s',
  stops: [
    [-60, '#8fe2ff'], [-40, '#58b1f5'], [-25, '#3586e4'], [-10, '#24549c'], [0, '#22262b'],
    [10, '#8a4a1c'], [25, '#cf5c08'], [40, '#f49a3a'], [60, '#ffd585'],
  ],
}
/** Inches. Small amounts get as much room as large ones. */
const RAIN: Palette = {
  unit: 'in',
  hideBelow: 0.01,
  stops: [
    [0.01, '#21454f'], [0.1, '#2b7078'], [0.25, '#38a187'], [0.5, '#9cc75a'], [1, '#f0cf4e'],
    [2, '#f08a35'], [3, '#dc4440'], [5, '#b82f7c'], [8, '#c986e0'], [12, '#fbf3ff'],
  ],
}

/**
 * Original palettes for this app, and what it shows until someone picks another one (see
 * built-in-palettes.ts). Hue carries the intensity here. Lightness does not rise all the way: in
 * reflectivity it climbs to 42 dBZ, falls until 64 dBZ and climbs again. The color-blind
 * friendly palettes in built-in-palettes.ts are the ones whose lightness only rises.
 */
export const PALETTES: Record<Product, Palette> = {
  CREF: REFLECTIVITY,
  CLEAN: WIND,
  SRV: WIND,
  /** 0.001 per second. Positive turns counterclockwise. */
  SHEAR: {
    unit: '/ks',
    stops: [
      [-20, '#bfeee4'], [-10, '#4f9d93'], [-4, '#28433f'], [0, '#1a1f23'], [4, '#4a3a2c'],
      [8, '#b9862f'], [12, '#f0cf4e'], [18, '#ee6a3c'], [25, '#e0367f'], [40, '#ffe3f4'],
    ],
  },
  /** 1: worth a look. 2: strong signs. */
  DEBRIS: { unit: '', kinds: true, stops: [[1, '#f0cf4e'], [2, '#ff3ea5']] },
  KDP: {
    unit: '°/km',
    stops: [
      [-2, '#4b4470'], [0, '#26313a'], [0.5, '#2b7078'], [1, '#38a187'], [2, '#b9cc55'],
      [3, '#f0a63c'], [5, '#dc4440'], [8, '#f4d3ff'],
    ],
  },
  /** The order the radar's own software uses, see CLASSES. */
  CLASS: {
    unit: '', kinds: true,
    stops: [
      [1, '#7a4a26'], [2, '#4d5254'], [3, '#9deef0'], [4, '#5aaef5'], [5, '#2f4fe0'], [6, '#2f9e58'], [7, '#b4e04a'],
      [8, '#e8b21f'], [9, '#b57af7'], [10, '#f0692f'], [11, '#d81f4e'], [12, '#ffb3e2'], [14, '#b4b0a8'],
    ],
  },
  TOPS: {
    unit: 'kft',
    hideBelow: 1,
    stops: [
      [1, '#26313a'], [10, '#2b5a78'], [20, '#38a187'], [30, '#9cc75a'], [40, '#f0cf4e'],
      [50, '#f08a35'], [60, '#dc4440'], [70, '#f4d3ff'],
    ],
  },
  VIL: {
    unit: 'kg/m²',
    hideBelow: 1,
    stops: [[1, '#24414d'], [10, '#2b7078'], [20, '#38a187'], [30, '#9cc75a'], [40, '#f0cf4e'], [50, '#f08a35'], [60, '#dc4440'], [70, '#c986e0'], [80, '#fbf3ff']],
  },
  RATE: { ...RAIN, unit: 'in/h' },
  RAIN1: RAIN,
  RAINT: RAIN,
  /** Millimetres. */
  MESH: HAIL(),
  MESHMAX: HAIL(),
  /** 0.001 per second. */
  ROTATION: {
    unit: '/ks',
    hideBelow: 3,
    stops: [[3, '#2f3f63'], [6, '#4f6fc0'], [9, '#38a187'], [12, '#f0cf4e'], [16, '#f08a35'], [22, '#dc4440'], [30, '#ffc6ee']],
  },
  REF: REFLECTIVITY,
  VEL: WIND,
  SW: {
    unit: 'm/s',
    stops: [[0, '#1d2733'], [4, '#2f5f7d'], [8, '#4fa39a'], [12, '#d9c65c'], [18, '#f2803c'], [30, '#fff0e2']],
  },
  ZDR: {
    unit: 'dB',
    stops: [
      [-4, '#5d4b8c'], [-1, '#4a5a78'], [0, '#39434d'], [1, '#2f8291'], [2, '#5cb87b'],
      [3.5, '#e6cf55'], [5, '#e8743b'], [8, '#ffe6ee'],
    ],
  },
  PHI: {
    unit: 'deg',
    stops: [[0, '#1f2f52'], [60, '#2b6c9b'], [120, '#3aa694'], [180, '#a5c95b'], [240, '#efb045'], [360, '#fbe9dc']],
  },
  RHO: {
    unit: '',
    stops: [
      [0.2, '#2b2140'], [0.5, '#5a3a8a'], [0.7, '#3f6fc0'], [0.8, '#36a6a8'], [0.9, '#8cc65f'],
      [0.95, '#efcb4c'], [0.98, '#ec7f3a'], [1.05, '#a83246'],
    ],
  },
}

function HAIL(): Palette {
  return {
    unit: 'mm',
    hideBelow: 3,
    stops: [[3, '#2b5a78'], [6, '#38a187'], [13, '#9cc75a'], [19, '#f0cf4e'], [25, '#f08a35'], [38, '#dc4440'], [51, '#b82f7c'], [76, '#c986e0'], [102, '#fbf3ff']],
  }
}

export type Rgb = readonly [number, number, number]
export type Rgba = readonly [number, number, number, number]

/** With how solid it is, from 0 to 255. */
export function parseColor(hex: string): Rgba {
  const n = Number.parseInt(hex.slice(1, 7), 16)
  return [n >> 16, (n >> 8) & 255, n & 255, hex.length > 7 ? Number.parseInt(hex.slice(7, 9), 16) : 255]
}

export const FOLDED_RGB: Rgb = [parseColor(FOLDED)[0], parseColor(FOLDED)[1], parseColor(FOLDED)[2]]

/** The color of a value, with how solid it is. Past either end it is the color of that end. */
export function rgbaAt(palette: Palette, value: number): Rgba {
  const { stops } = palette
  if (palette.kinds) return parseColor((stops.find(([v]) => v === Math.round(value)) ?? stops.at(-1)!)[1])
  // The last stop at or below the value, so that of two stops at one value the later one counts.
  const at = stops.findLastIndex(([v]) => v <= value)
  if (at < 0) return parseColor(stops[0]![1])
  const [v0, c0, end] = stops[at]!
  const next = stops[at + 1]
  if (!next) return parseColor(c0)
  const a = parseColor(c0)
  if (palette.stepped) return a
  const b = parseColor(end ?? next[1])
  const t = (value - v0) / (next[0] - v0)
  const mix = (i: 0 | 1 | 2 | 3) => Math.round(a[i] + (b[i] - a[i]) * t)
  return [mix(0), mix(1), mix(2), mix(3)]
}

export function colorAt(palette: Palette, value: number): Rgb {
  const [r, g, b] = rgbaAt(palette, value)
  return [r, g, b]
}

/**
 * Why a palette leaves the map clear at a value, where it does: the value is under the lowest
 * one shown, or its color there is fully see-through. Null where it is drawn, however faintly.
 * These are the two ways `buildLookup` ends up with nothing to see, so a cursor reading that
 * asks here cannot disagree with the map.
 */
export function hiddenAt(palette: Palette, value: number): 'below' | 'clear' | null {
  if (palette.hideBelow !== undefined && value < palette.hideBelow) return 'below'
  return rgbaAt(palette, value)[3] === 0 ? 'clear' : null
}

/** RGBA for every raw gate code, so the GPU can color a gate with one lookup. */
export function buildLookup(of: Product | Palette, scale: number, offset: number, codes = 256, atLeastBit = 0): Uint8Array {
  const palette = typeof of === 'string' ? PALETTES[of] : of
  const lut = new Uint8Array(codes * 4)
  lut.set([0, 0, 0, 0], BELOW_THRESHOLD * 4)
  lut.set(parseColor(palette.folded ?? FOLDED), RANGE_FOLDED * 4)
  for (let code = 2; code < codes; code++) {
    const value = ((atLeastBit ? code & ~atLeastBit : code) - offset) / scale
    if (palette.hideBelow !== undefined && value < palette.hideBelow) continue
    lut.set(rgbaAt(palette, value), code * 4)
  }
  return lut
}
