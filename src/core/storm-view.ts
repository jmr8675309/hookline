import type { Rotation, Storm, StormStatus } from '../shared/api'

/**
 * What the user can show or hide. The weaker ones start hidden, or steady rain fills the map with tracks.
 * `plain` is the name in the simple view, which uses no radar terms.
 */
export const STORM_PARTS = [
  { part: 'tracks', name: 'Storm tracks', plain: 'Storms and their paths', on: true },
  { part: 'weak', name: 'Weaker storms, under 45 dBZ', plain: 'Weaker storms', on: false },
  { part: 'hail', name: 'Hail, 50% chance or more', plain: 'Hail, 50% chance or more', on: true },
  { part: 'rotation', name: 'Rotation, strength 5 or more, and TVS', plain: 'Strong rotation, and possible tornado rotation', on: true },
  { part: 'weakRotation', name: 'Weaker rotation', plain: 'Weaker rotation', on: false },
] as const
export type StormPart = (typeof STORM_PARTS)[number]['part']

/** The short form, for the map and for the line of the rotation that carries the signature. The caution stands above that line. */
const PLAIN_TVS_SHORT = 'Possible tornado rotation'
/**
 * The simple view's words for the radar's tornado signature (TVS). They say whose finding it is,
 * so that it is not taken for a tornado warning or for something that Hookline worked out.
 */
export const PLAIN_TVS = `${PLAIN_TVS_SHORT}, as flagged by the radar's software`
/** The same caution in both views, after their own words for the signature. */
const NOT_PROOF = 'This is not proof of a tornado, and tornadoes also happen without it.'

/** A knot and a mile per hour, both in meters per second: NIST Special Publication 811 (2008), appendix B. */
const MPH_PER_KNOT = 1.15078
const POINTS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']

export const hasTvs = (s: Storm, rotations: Rotation[]): boolean => (s.details?.tvs ?? false) || rotations.some((r) => r.tvs && r.storm === s.id)
export const hasHail = (s: Storm): boolean => (s.details?.hail?.chance ?? 0) >= 50
/** The radar ranks rotation from 1 to 25. From this rank on it is strong here: the limit between the two switches for rotation. */
const STRONG_RANK = 5
const isStrongRotation = (r: Rotation): boolean => r.tvs || r.rank >= STRONG_RANK
/** The simple view leaves out the rank, so it says on which side of that limit a rotation lies. Else a rank of 2 reads like one of 20. */
const plainRotation = (rank: number): string => `${rank >= STRONG_RANK ? 'Strong' : 'Weaker'} rotation seen by the radar`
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

/** The simple view leaves out the chance of "severe" hail, a term of the radar's software that the size already covers. */
export function describeHail(s: Storm, detailed: boolean, simple = false): string {
  const hail = s.details?.hail
  if (s.details === null) return detailed ? 'No more details, because it is one of the weakest storms here' : 'Hail: no data for this scan'
  if (!hail) return 'Hail: storm is too far away to tell'
  if (hail.chance === 0) return 'Hail: not expected'
  const size = `Hail: ${hail.chance}% chance, ${hail.under ? '' : 'up to '}${hailSize(hail)}`
  return simple ? size : `${size}. Severe hail: ${hail.severeChance}%`
}

/** The simple view leaves out the height of the base, and says strong or weaker in place of the radar's rank from 1 to 25. */
export function describeRotation(r: Rotation, simple = false): string {
  const [near, mph] = [r.lowLevel ? ', near the ground' : '', Math.round(r.maxKnots * MPH_PER_KNOT)]
  if (simple) return `${r.tvs ? PLAIN_TVS_SHORT : plainRotation(r.rank)}${near}, spinning at up to ${mph} mph`
  return `Rotation: strength ${r.rank} of 25${near}, up to ${mph} mph, base ${r.baseUnder ? 'under ' : ''}${(r.baseKft * 1000).toLocaleString('en-US')} ft`
}

// What the list, the details and the map say about one storm. The full view names it by the radar's
// code and gives the radar's numbers. The simple view uses plain words, and leaves out the code,
// dBZ, VIL and the rank of a rotation.

export const partName = (part: StormPart, simple: boolean): string => STORM_PARTS.find((p) => p.part === part)![simple ? 'plain' : 'name']

/** Rotation outside any storm already has a full name, and a code of two characters is a storm's. */
const isCode = (id: string): boolean => id.length <= 2

/** The heading of a storm. In the simple view, how strong it is by the same limit that hides the weaker ones. */
export function stormName(s: Storm, status: StormStatus, simple: boolean): string {
  if (!simple) return isCode(s.id) ? `Storm ${s.id}` : s.id
  if (s.alone) return 'Rotation'
  if (isWeak(s, status)) return 'Weaker storm'
  // Without details nothing says how strong it is, unless hail or rotation does.
  const known = s.details !== null || hasHail(s) || hasTvs(s, status.rotations) || status.rotations.some((r) => r.storm === s.id && isStrongRotation(r))
  return known ? 'Strong storm' : 'Storm'
}

/** A storm that was open and is no longer reported. Only its name is left to go by. */
export function describeGone(id: string, simple: boolean): string {
  if (!simple) return `${isCode(id) ? `Storm ${id}` : id} is not in the newest scan.`
  return `That ${isCode(id) ? 'storm' : 'rotation'} is not in the newest scan.`
}

/**
 * One line of the list: what it is, where it is going, and what stands out about it.
 * `shown` are the rotations that the switches leave on the map. The line speaks only of those, or
 * it would name a rotation that the user has switched off and that nothing on the map marks.
 */
export function stormRow(s: Storm, status: StormStatus, shown: Rotation[], simple: boolean): { title: string; movement: string; extra: string[] } {
  const tvs = hasTvs(s, shown)
  const strongest = Math.max(0, ...shown.filter((r) => r.storm === s.id).map((r) => r.rank))
  const chance = s.details?.hail?.chance ?? 0
  const movement = s.alone ? 'Not part of a tracked storm' : describeMovement(s)
  if (simple) {
    // A tornado signature is rotation too, so it is named once.
    const extra = [tvs ? PLAIN_TVS : strongest ? plainRotation(strongest) : '', chance ? `Hail ${chance}% chance` : '']
    return { title: stormName(s, status, true), movement, extra: extra.filter(Boolean) }
  }
  const extra = [tvs ? 'Tornado signature' : '', strongest ? `Rotation strength ${strongest}` : '', chance ? `Hail ${chance}%` : '']
  return { title: s.details ? `${s.id}, ${s.details.maxDbz} dBZ` : s.id, movement, extra: extra.filter(Boolean) }
}

/** Said above the details of a storm with a tornado signature. */
export const tvsCaution = (simple: boolean): string =>
  `${simple ? `${PLAIN_TVS}.` : 'Tornado signature (TVS): the radar sees tight rotation.'} ${NOT_PROOF}`

/** The details of one storm, a line each. */
export function stormFacts(s: Storm, status: StormStatus, simple: boolean): string[] {
  const facts = [s.alone ? 'Not part of a storm that the radar tracks' : describeMovement(s)]
  if (s.details) {
    const top = `Top: ${s.details.topAtLeast ? 'at least ' : ''}${Math.round(s.details.topKft * 1000).toLocaleString('en-US')} ft`
    facts.push(...(simple ? [top] : [`Strongest echo: ${s.details.maxDbz} dBZ`, top, `Water in the storm (VIL): ${s.details.vil} kg/m²`]))
  }
  if (!s.alone) facts.push(describeHail(s, status.detailed, simple))
  return [...facts, ...status.rotations.filter((r) => r.storm === s.id).map((r) => describeRotation(r, simple))]
}

/**
 * What the map writes beside a storm, a line each. The radar's code for it says nothing to a
 * newcomer, so the simple view leaves it out and keeps what matters: hail and a tornado signature.
 */
export function stormLabel(s: Storm, marks: { tvs: boolean; hail: boolean }, simple: boolean): string {
  const lines = [simple ? '' : s.id, marks.tvs ? (simple ? PLAIN_TVS_SHORT : 'TVS') : '', marks.hail ? `Hail ${hailSize(s.details!.hail!)}` : '']
  return lines.filter(Boolean).join('\n')
}
