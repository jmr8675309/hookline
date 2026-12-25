import { BELOW_THRESHOLD, RANGE_FOLDED, type Product } from './types'

/** Physical value, then the color at that value. Colors between stops are blended. */
export type Stop = readonly [value: number, hex: string]

export interface Palette {
  unit: string
  stops: readonly Stop[]
  /** Values under this are not drawn. They still show in the readout. */
  hideBelow?: number
  /** The values are kinds, not amounts, so colors are never blended. */
  kinds?: true
}

/** Away from every palette, so a folded gate never looks like a value. */
const FOLDED = '#8a6f86'

const REFLECTIVITY: Palette = {
  unit: 'dBZ',
  hideBelow: 5,
  stops: [
    [5, '#24414d'], [15, '#2b7078'], [25, '#38a187'], [35, '#9cc75a'], [42, '#f0cf4e'],
    [50, '#f08a35'], [57, '#dc4440'], [64, '#b82f7c'], [70, '#c986e0'], [80, '#fbf3ff'],
  ],
}
const WIND: Palette = {
  unit: 'm/s',
  stops: [
    [-60, '#e3f8ff'], [-40, '#86d3fa'], [-25, '#3d93e6'], [-10, '#24549c'], [0, '#22262b'],
    [10, '#8a4a1c'], [25, '#dd7f27'], [40, '#fbba62'], [60, '#fff3dc'],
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

/** Original palettes for this app. Lightness rises with intensity. */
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

type Rgb = readonly [number, number, number]

const parse = (hex: string): Rgb => {
  const n = Number.parseInt(hex.slice(1), 16)
  return [n >> 16, (n >> 8) & 255, n & 255]
}

export const FOLDED_RGB = parse(FOLDED)

export function colorAt(palette: Palette, value: number): Rgb {
  const { stops } = palette
  if (palette.kinds) return parse((stops.find(([v]) => v === Math.round(value)) ?? stops.at(-1)!)[1])
  const first = stops[0]!
  const last = stops[stops.length - 1]!
  if (value <= first[0]) return parse(first[1])
  if (value >= last[0]) return parse(last[1])
  const hi = stops.findIndex(([v]) => v >= value)
  const [v0, c0] = stops[hi - 1]!
  const [v1, c1] = stops[hi]!
  const t = (value - v0) / (v1 - v0)
  const a = parse(c0)
  const b = parse(c1)
  const mix = (i: 0 | 1 | 2) => Math.round(a[i] + (b[i] - a[i]) * t)
  return [mix(0), mix(1), mix(2)]
}

/** RGBA for every raw gate code, so the GPU can color a gate with one lookup. */
export function buildLookup(product: Product, scale: number, offset: number, codes = 256, atLeastBit = 0): Uint8Array {
  const palette = PALETTES[product]
  const lut = new Uint8Array(codes * 4)
  lut.set([0, 0, 0, 0], BELOW_THRESHOLD * 4)
  lut.set([...FOLDED_RGB, 255], RANGE_FOLDED * 4)
  for (let code = 2; code < codes; code++) {
    const value = ((atLeastBit ? code & ~atLeastBit : code) - offset) / scale
    if (palette.hideBelow !== undefined && value < palette.hideBelow) continue
    lut.set([...colorAt(palette, value), 255], code * 4)
  }
  return lut
}
