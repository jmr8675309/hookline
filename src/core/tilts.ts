import type { Moment, MomentSweep, Tilt, Volume } from './types'

/** Planned angles are exact, so this only absorbs rounding. Real tilts can be 0.08 apart. */
const SAME_PLANNED_DEG = 0.02
/** Without planned angles we have to guess from the measured ones, which drift. */
const SAME_MEASURED_DEG = 0.1
/** Absorbs floating point error, so 0.7 and 0.8 count as 0.1 apart. */
const EPSILON_DEG = 1e-6
/** A sweep with fewer gates than this share of the longest one is a short-range repeat. */
const FULL_RANGE_SHARE = 0.9
/** A sweep covering less than this share of the widest one was cut off partway. */
const FULL_CIRCLE_SHARE = 0.98
/** Scans in one loop may use different patterns. Their tilts match when this close. */
export const SAME_VIEW_DEG = 0.3
/** Airport radars have finer gates than this, except in their far-reaching sweep. */
const FINE_GATE_KM = 0.2
/** A lowest tilt with more missing than this is not worth showing. */
const USABLE_CIRCLE_SHARE = 0.9

/** Every velocity sweep, also repeats. Together they show the wind best. */
export const velocitiesOf = (sweeps: readonly MomentSweep[]): MomentSweep[] => sweeps.filter((s) => s.moment === 'VEL')

const angle = (s: MomentSweep): number => s.plannedDeg ?? s.elevationDeg
const degreesCovered = (s: MomentSweep): number => s.azimuthsDeg.length * s.azWidthDeg

/**
 * Groups a volume's sweeps into tilts, lowest first. A radar repeats its low
 * elevations within one scan, so each moment keeps only its newest sweep, leaving
 * out repeats that were cut off partway and the short-range reflectivity that
 * comes along with a velocity sweep. Closeness is measured from the lowest sweep
 * in the group, so nearby sweeps cannot chain together into one wide tilt.
 */
export function buildTilts(v: Volume): Tilt[] {
  const groups: MomentSweep[][] = []
  for (const sweep of [...v.sweeps].sort((a, b) => angle(a) - angle(b))) {
    const group = groups.at(-1)
    if (group && sameTilt(group[0]!, sweep)) group.push(sweep)
    else groups.push([sweep])
  }
  return groups.flatMap((group) => {
    const fine = group.filter((s) => s.gateKm < FINE_GATE_KM)
    const coarse = group.filter((s) => s.gateKm >= FINE_GATE_KM)
    return fine.length > 0 && coarse.length > 0 ? [toTilt(fine), { ...toTilt(coarse), far: true as const }] : [toTilt(group)]
  })
}

function toTilt(group: MomentSweep[]): Tilt {
  const byMoment: Tilt['byMoment'] = {}
  for (const moment of new Set(group.map((s) => s.moment as Moment))) byMoment[moment] = whole(group, moment).reduce((held, s) => (s.startMs > held.startMs ? s : held))
  const firstRef = byMoment.REF && whole(group, 'REF').reduce((held, s) => (s.startMs < held.startMs ? s : held))
  return { elevationDeg: angle(group[0]!), byMoment, ...(firstRef && firstRef !== byMoment.REF ? { firstRef } : {}) }
}

function sameTilt(lowest: MomentSweep, s: MomentSweep): boolean {
  const planned = lowest.plannedDeg !== undefined && s.plannedDeg !== undefined
  return angle(s) - angle(lowest) <= (planned ? SAME_PLANNED_DEG : SAME_MEASURED_DEG) + EPSILON_DEG
}

/** Sweeps that go all the way round and out. Range is compared only among complete circles, so one always qualifies. */
function whole(group: MomentSweep[], moment: Moment): MomentSweep[] {
  const all = group.filter((s) => s.moment === moment)
  const widest = Math.max(...all.map(degreesCovered))
  const circles = all.filter((s) => degreesCovered(s) >= widest * FULL_CIRCLE_SHARE)
  const longest = Math.max(...circles.map((s) => s.gateCount))
  return circles.filter((s) => s.gateCount >= longest * FULL_RANGE_SHARE)
}

/** The tilt with this product nearest to an angle, or null when none is close. */
export function findTilt(tilts: Tilt[], moment: Moment, elevationDeg: number, far = false): Tilt | null {
  const off = (t: Tilt) => Math.abs(t.elevationDeg - elevationDeg)
  const best = tilts.filter((t) => t.byMoment[moment] && (t.far ?? false) === far).sort((a, b) => off(a) - off(b))[0]
  return best && off(best) <= SAME_VIEW_DEG ? best : null
}

/** Throws when the radar stopped partway, so that the scan before it stays on screen. */
export function assertUsable(v: Volume, tilts: Tilt[]): void {
  const covered = Math.max(0, ...Object.values(tilts[0]?.byMoment ?? {}).map(degreesCovered))
  if (covered < 360 * USABLE_CIRCLE_SHARE) {
    throw new Error(`The scan is incomplete: its lowest tilt covers ${covered} of 360 degrees`)
  }
  if (!v.finished) throw new Error(`The radar stopped partway through the scan, after ${tilts.length} tilts`)
}
