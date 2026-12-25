import type { AlertKind } from '../core/alerts'
import { STORM_PARTS, type StormPart } from '../core/storm-view'

/** The loop lengths to choose from, in scans. */
export const LOOP_LENGTHS: readonly number[] = [10, 20, 40, 80]
/** The loop speeds that the simple view offers by name, in scans a second. */
export const LOOP_SPEEDS: readonly (readonly [name: string, perSecond: number])[] = [['Slow', 3], ['Normal', 6], ['Fast', 12]]
/** The slowest and the fastest loop that the full view offers, in scans a second. Whole numbers only. */
export const LOOP_PER_SECOND = { least: 1, most: 30 }
/** How much longer the newest scan can stay on screen before a loop starts over, in seconds. */
export const LOOP_HOLDS_S: readonly number[] = [0, 0.5, 1, 1.5, 2, 2.5, 3]

/**
 * What the user set besides the view and the colors, kept for the next start. Each value
 * stands on its own: one that is missing or damaged takes its first value, and the others stay.
 */
export interface KeptSettings {
  /** How many scans a loop holds, as chosen. With several maps it can hold fewer. */
  loopScans: number
  /** How many scans of a loop are shown in a second. */
  loopPerSecond: number
  /** How much longer than the others the newest scan stays on screen, in seconds. */
  loopHoldS: number
  /** The kinds of warning that are kept off the map and out of the list. */
  hiddenKinds: AlertKind[]
  /** The switches of the storm list that are on. */
  stormParts: StormPart[]
  /** The tilt that was chosen. The nearest one is taken where a radar has no such tilt. */
  tilt: { elevationDeg: number; far: boolean }
  /**
   * Where the map was, and for which radar: it is only gone back to while that radar is the
   * chosen one. Null until a radar was chosen. `zoom` is that of one map that fills the window,
   * because several maps show the same ground from farther away.
   */
  map: { site: string; lon: number; lat: number; zoom: number } | null
}

/** As on a first start. */
export const FIRST_KEPT: KeptSettings = {
  loopScans: 10,
  loopPerSecond: 6,
  loopHoldS: 0.5,
  hiddenKinds: ['flood'], // Often over a hundred at once, and lasting for days.
  stormParts: STORM_PARTS.filter((p) => p.on).map((p) => p.part),
  tilt: { elevationDeg: 0.5, far: false },
  map: null,
}
