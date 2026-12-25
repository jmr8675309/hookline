/** `IR`: infrared, day and night. `VAPOR`: water vapor high up. `VISIBLE`: sunlight only. */
export type SatelliteBand = 'IR' | 'VAPOR' | 'VISIBLE'

/** One picture in the satellite's own view of the earth, cut out around a place. */
export interface SatelliteImage {
  band: SatelliteBand
  /** Such as `GOES-19`. */
  satellite: string
  startMs: number
  /** Where the satellite hangs and the shape of the earth, as written in the file. */
  view: { lonDeg: number; heightM: number; equatorM: number; poleM: number; sweep: 'x' | 'y' }
  /** Scan angles in radians of the center of the first pixel, and the step to the next. `dy` is negative: north comes first. */
  x0: number
  y0: number
  dx: number
  dy: number
  cols: number
  rows: number
  /** Value = (raw - offset) / scale: degrees Celsius, or for VISIBLE the reflectance from 0 to 1. Raw 0 means nothing. */
  scale: number
  offset: number
  raw: Uint16Array
}

/** Lightning seen from above, inside clouds as well as to the ground. */
export interface Flash { lat: number; lon: number; timeMs: number }
/** How long a flash stays on the map. */
export const FLASH_MINUTES = 15
