import type { Rotation, Storm, StormStatus } from '../shared/api'

/** What the user can show or hide. The weaker ones start hidden, or steady rain fills the map with tracks. */
export const STORM_PARTS = [
  { part: 'tracks', name: 'Storm tracks', on: true },
  { part: 'weak', name: 'Weaker storms, under 45 dBZ', on: false },
  { part: 'hail', name: 'Hail, 50% chance or more', on: true },
  { part: 'rotation', name: 'Rotation, strength 5 or more, and TVS', on: true },
  { part: 'weakRotation', name: 'Weaker rotation', on: false },
] as const
export type StormPart = (typeof STORM_PARTS)[number]['part']

/** A knot and a mile per hour, both in meters per second: NIST Special Publication 811 (2008), appendix B. */
const MPH_PER_KNOT = 1.15078
const POINTS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']

export const hasTvs = (s: Storm, rotations: Rotation[]): boolean => (s.details?.tvs ?? false) || rotations.some((r) => r.tvs && r.storm === s.id)
export const hasHail = (s: Storm): boolean => (s.details?.hail?.chance ?? 0) >= 50
const isStrongRotation = (r: Rotation): boolean => r.tvs || r.rank >= 5
/** The radar leaves the weakest storms out of its details. Without any details, nothing says that a storm is weak. */
const isWeak = (s: Storm, { rotations, detailed }: StormStatus): boolean =>
  (s.details ? s.details.maxDbz < 45 : detailed) && !hasHail(s) && !hasTvs(s, rotations) && !rotations.some((r) => r.storm === s.id && isStrongRotation(r))

export interface StormView { storms: Storm[]; rotations: Rotation[] }

export function visibleStorms(status: StormStatus, shown: ReadonlySet<StormPart>): StormView {
  const all = status.rotations
  const danger = (s: Storm): number =>
    (hasTvs(s, all) ? 1e6 : 0) + 1000 * Math.max(0, ...all.filter((r) => r.storm === s.id && isStrongRotation(r)).map((r) => r.rank)) +
    (hasHail(s) ? 500 + 100 * s.details!.hail!.maxInches : 0) + (s.details?.maxDbz ?? 0)
  const seen = (r: Rotation): boolean => shown.has(isStrongRotation(r) ? 'rotation' : 'weakRotation')
  const wanted = (s: Storm): boolean => {
    if (s.alone) return all.some((r) => r.storm === s.id && seen(r))
    if (shown.has('rotation') && hasTvs(s, all)) return true // Also while tracks are off.
    return shown.has(isWeak(s, status) ? 'weak' : 'tracks')
  }
  return { storms: status.storms.filter(wanted).sort((a, b) => danger(b) - danger(a)), rotations: all.filter(seen) }
}

export function countParts(status: StormStatus): Record<StormPart, number> {
  const { rotations } = status
  const storms = status.storms.filter((s) => !s.alone)
  const weak = storms.filter((s) => isWeak(s, status)).length
  const strong = rotations.filter(isStrongRotation)
  // The storm table can report a tornado signature that has no rotation of its own.
  const tableOnly = storms.filter((s) => s.details?.tvs && !strong.some((r) => r.storm === s.id)).length
  return { tracks: storms.length - weak, weak, hail: storms.filter(hasHail).length, rotation: strong.length + tableOnly, weakRotation: rotations.length - strong.length }
}

export function describeMovement(s: Storm): string {
  if (!s.movement) return 'Movement not known yet'
  const { fromDeg, knots } = s.movement
  if (knots === 0) return 'Not moving'
  return `Moving ${POINTS[Math.round(((fromDeg + 180) % 360) / 45) % 8]} at ${Math.round(knots * MPH_PER_KNOT)} mph`
}

/** The largest hail of a storm, as the radar gave it. Often it says no more than "under half an inch", and that must not turn into a size. */
export const hailSize = (hail: { maxInches: number; under: boolean }): string => `${hail.under ? 'under ' : ''}${hail.maxInches.toFixed(2)} in`

export function describeHail(s: Storm, detailed: boolean): string {
  const hail = s.details?.hail
  if (s.details === null) return detailed ? 'No more details, because it is one of the weakest storms here' : 'Hail: no data for this scan'
  if (!hail) return 'Hail: storm is too far away to tell'
  if (hail.chance === 0) return 'Hail: not expected'
  return `Hail: ${hail.chance}% chance, ${hail.under ? '' : 'up to '}${hailSize(hail)}. Severe hail: ${hail.severeChance}%`
}

export function describeRotation(r: Rotation): string {
  return `Rotation: strength ${r.rank} of 25${r.lowLevel ? ', near the ground' : ''}, up to ${Math.round(r.maxKnots * MPH_PER_KNOT)} mph, base ${r.baseUnder ? 'under ' : ''}${(r.baseKft * 1000).toLocaleString('en-US')} ft`
}
