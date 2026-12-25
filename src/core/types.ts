/** What the radar measures, straight from Level 2. */
export type Moment = 'REF' | 'VEL' | 'SW' | 'ZDR' | 'PHI' | 'RHO'
/** Worked out by this app from Level 2. */
export type Derived = 'CLEAN' | 'SRV' | 'CREF' | 'SHEAR' | 'DEBRIS'
/** Made by the radar's own software, as Level 3 files. */
export type Official = 'KDP' | 'CLASS' | 'TOPS' | 'VIL' | 'RATE' | 'RAIN1' | 'RAINT'
/** National grids that NOAA merges from many radars (MRMS). */
export type GridProduct = 'MESH' | 'MESHMAX' | 'ROTATION'
/** Everything that is drawn as beams around one radar. */
export type SweepProduct = Moment | Derived | Official
export type Product = SweepProduct | GridProduct
/** What the page asks for. It works out storm-relative velocity itself, from CLEAN. */
export type Asked = Exclude<Product, 'SRV'>

/** Raw gate codes that are states, never physical values. */
export const BELOW_THRESHOLD = 0
export const RANGE_FOLDED = 1
/** The same code in a grid: no radar covers this place, so nothing is known about it. */
export const UNCOVERED = 1

/** Physical value = (raw - offset) / scale, for raw of 2 or more. */
export interface MomentSweep {
  moment: SweepProduct
  /** Measured angle of the dish. Use this for geometry. */
  elevationDeg: number
  /** Angle the radar was told to scan. Repeats of one tilt share it exactly. */
  plannedDeg?: number
  startMs: number
  /** For a picture made from several sweeps: when the oldest of them began. `startMs` is then that of the newest. */
  sinceMs?: number
  azimuthsDeg: Float32Array
  azWidthDeg: 0.5 | 1
  gateCount: number
  firstGateKm: number
  gateKm: number
  scale: number
  offset: number
  /** Row-major: radials x gateCount. */
  raw: Uint16Array
  /** Per beam: the fastest speed in m/s it can tell apart. Faster wind wraps around. Velocity only. */
  nyquistMs?: Float32Array
  /** Codes with this bit mean "at least this much". Take the bit off before scaling. */
  atLeastBit?: number
}

/** Values on a grid of latitude and longitude, cut out around a radar. Codes work as in a sweep, but 1 means that no radar covers this place. */
export interface Grid {
  product: GridProduct
  timeMs: number
  /** Outer edges of the first cell, in degrees. Rows run from north to south. */
  west: number
  north: number
  stepDeg: number
  cols: number
  rows: number
  scale: number
  offset: number
  raw: Uint16Array
}

export interface Volume {
  site: string
  startMs: number
  /** Antenna height above sea level in metres, when the scan gives one. */
  antennaM?: number
  /** Whether the radar marked the end of the scan. If not, it stopped partway. */
  finished: boolean
  sweeps: MomentSweep[]
}

export interface Tilt {
  elevationDeg: number
  byMoment: Partial<Record<Moment, MomentSweep>>
  /** Airport radars only: the coarse sweep that reaches far, apart from the fine ones at the same angle. */
  far?: true
  /** The first of the scan's repeated reflectivity sweeps, when `byMoment` holds a later one. For the composite. */
  firstRef?: MomentSweep
}
