import type { Rotation, Storm, StormStatus } from '../shared/api'
import { distance, feet, movement, MS_PER_KNOT, speed, UNIT_WORDS, USUAL_UNITS, type SpeedUnit, type Units } from './format'
import { rangeAzimuth } from './geometry'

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

/**
 * Without a unit, in the plain words of the simple view: "Moving northeast at 40 mph". With one,
 * as the radar reports it: "Moving from 250° at 35 kt".
 */
export function describeMovement(s: Storm, unit?: SpeedUnit): string {
  if (!s.movement) return 'Movement not known yet'
  const { fromDeg, knots } = s.movement
  if (knots === 0) return 'Not moving'
  return `Moving ${movement(fromDeg, knots * MS_PER_KNOT, unit)}`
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

/**
 * The simple view leaves out the height of the base, and says strong or weaker in place of the
 * radar's rank from 1 to 25. Its speed is always in miles per hour. The full view has `unit`.
 */
export function describeRotation(r: Rotation, simple = false, unit: SpeedUnit = 'mph'): string {
  const [near, fastest] = [r.lowLevel ? ', near the ground' : '', r.maxKnots * MS_PER_KNOT]
  if (simple) return `${r.tvs ? PLAIN_TVS_SHORT : plainRotation(r.rank)}${near}, spinning at up to ${speed(fastest, 'mph')}`
  return `Rotation: strength ${r.rank} of 25${near}, up to ${speed(fastest, unit)}, base ${r.baseUnder ? 'under ' : ''}${feet(r.baseKft * 1000)}`
}

// What the list, the details and the map say about one storm. The full view names it by the radar's
// code and gives the radar's numbers: movement as where it comes from in degrees, and speeds in
// the unit that was chosen. The simple view uses plain words and miles per hour, and leaves out
// the code, dBZ, VIL and the rank of a rotation.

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
export function stormRow(s: Storm, status: StormStatus, shown: Rotation[], simple: boolean, unit: SpeedUnit = 'mph'): { title: string; movement: string; extra: string[] } {
  const tvs = hasTvs(s, shown)
  const strongest = Math.max(0, ...shown.filter((r) => r.storm === s.id).map((r) => r.rank))
  const chance = s.details?.hail?.chance ?? 0
  const moving = s.alone ? 'Not part of a tracked storm' : describeMovement(s, simple ? undefined : unit)
  if (simple) {
    // A tornado signature is rotation too, so it is named once.
    const extra = [tvs ? PLAIN_TVS : strongest ? plainRotation(strongest) : '', chance ? `Hail ${chance}% chance` : '']
    return { title: stormName(s, status, true), movement: moving, extra: extra.filter(Boolean) }
  }
  const extra = [tvs ? 'Tornado signature' : '', strongest ? `Rotation strength ${strongest}` : '', chance ? `Hail ${chance}%` : '']
  return { title: s.details ? `${s.id}, ${s.details.maxDbz} dBZ` : s.id, movement: moving, extra: extra.filter(Boolean) }
}

/** Said above the details of a storm with a tornado signature. */
export const tvsCaution = (simple: boolean): string =>
  `${simple ? `${PLAIN_TVS}.` : 'Tornado signature (TVS): the radar sees tight rotation.'} ${NOT_PROOF}`

/** The details of one storm, a line each. */
export function stormFacts(s: Storm, status: StormStatus, simple: boolean, unit: SpeedUnit = 'mph'): string[] {
  const facts = [s.alone ? 'Not part of a storm that the radar tracks' : describeMovement(s, simple ? undefined : unit)]
  if (s.details) {
    const top = `Top: ${s.details.topAtLeast ? 'at least ' : ''}${feet(s.details.topKft * 1000)}`
    facts.push(...(simple ? [top] : [`Strongest echo: ${s.details.maxDbz} dBZ`, top, `Water in the storm (VIL): ${s.details.vil} kg/m²`]))
  }
  if (!s.alone) facts.push(describeHail(s, status.detailed, simple))
  return [...facts, ...status.rotations.filter((r) => r.storm === s.id).map((r) => describeRotation(r, simple, unit))]
}

/**
 * What the map writes beside a storm, a line each. The radar's code for it says nothing to a
 * newcomer, so the simple view leaves it out and keeps what matters: hail and a tornado signature.
 */
export function stormLabel(s: Storm, marks: { tvs: boolean; hail: boolean }, simple: boolean): string {
  const lines = [simple ? '' : s.id, marks.tvs ? (simple ? PLAIN_TVS_SHORT : 'TVS') : '', marks.hail ? `Hail ${hailSize(s.details!.hail!)}` : '']
  return lines.filter(Boolean).join('\n')
}

// The same storms as a table, for the full view: one row a storm, with the radar's own numbers
// side by side, so that storms can be compared and put in order by any of them. Its distances and
// speeds are in the units that were chosen. A column is put in order by the number itself, which
// no unit changes, and never by what the cell says.

/**
 * The columns, in the order of the table. `down`: a first click on the heading puts the highest
 * value first, which is what one looks for in a strength. `help` is said when the pointer rests
 * on the heading. `said`: what the column is sorted by, and which end comes first, highest and lowest.
 */
export const STORM_COLUMNS = [
  { key: 'id', name: 'ID', down: false, help: 'The radar\'s code for the storm', said: ['ID', 'Z to A', 'A to Z'] },
  { key: 'bearing', name: 'Bearing', down: false, help: 'Direction from the radar to the storm', said: ['bearing', 'highest first', 'lowest first'] },
  { key: 'distance', name: 'Distance', down: false, help: 'From the radar, over the ground', said: ['distance', 'farthest first', 'nearest first'] },
  { key: 'dbz', name: 'Max dBZ', down: true, help: 'Strongest echo', said: ['max dBZ', 'highest first', 'lowest first'] },
  { key: 'top', name: 'Top', down: true, help: 'Height of the top of the storm', said: ['top', 'highest first', 'lowest first'] },
  { key: 'vil', name: 'VIL', down: true, help: 'Water in the storm, in kg/m²', said: ['VIL', 'highest first', 'lowest first'] },
  { key: 'hail', name: 'Hail', down: true, help: 'Chance of hail', said: ['chance of hail', 'highest first', 'lowest first'] },
  { key: 'severe', name: 'Severe hail', down: true, help: 'Chance of severe hail', said: ['chance of severe hail', 'highest first', 'lowest first'] },
  { key: 'size', name: 'Hail size', down: true, help: 'Largest hail expected', said: ['hail size', 'largest first', 'smallest first'] },
  { key: 'movement', name: 'Moves from', down: true, help: 'Where it comes from, as with wind, and its speed. Sorted by speed.', said: ['speed', 'fastest first', 'slowest first'] },
  { key: 'rotation', name: 'Rotation', down: true, help: 'Strength of its strongest rotation on the map, from 1 to 25. TVS marks a tornado signature. "Not shown": it has rotation that is switched off above.', said: ['rotation strength', 'strongest first', 'weakest first'] },
] as const
export type StormColumn = (typeof STORM_COLUMNS)[number]['key']
export interface StormSort { column: StormColumn; down: boolean }

/** What is said when the pointer rests on a heading. The two columns with a unit name it in full. */
export function columnHelp(column: StormColumn, units: Units = USUAL_UNITS): string {
  const { help } = STORM_COLUMNS.find((c) => c.key === column)!
  if (column === 'distance') return `${help}, in ${UNIT_WORDS[units.distance]}`
  return column === 'movement' ? help.replace('its speed', `its speed in ${UNIT_WORDS[units.speed]}`) : help
}

/** What a cell says, and the value it is sorted by. Null where the radar gives nothing: such a cell says so, and goes last either way. */
export interface StormCell { text: string; value: number | string | null }
export interface StormTableRow { storm: Storm; tvs: boolean; cells: Record<StormColumn, StormCell> }

/** In place of a value that the radar does not give. */
const NONE: StormCell = { text: 'no data', value: null }
const cell = (text: string, value: number | string): StormCell => ({ text, value })

/**
 * The rows of the table, in the order of the list: the most dangerous first. `radar` is where the
 * radar stands, for the bearing and the distance. As in the list, rotation counts only while the map shows it.
 * `units`: the ones that the distance and the speed are written in.
 * `all`: every rotation that the radar gave, also what a switch keeps off the map, so that a storm
 * with such a one is not said to have none. Null while the radar's rotation has not arrived, when
 * nothing is known. Left out, the map shows all there is.
 */
export function stormTable({ storms, rotations }: StormView, radar: { lat: number; lon: number } | null, units: Units = USUAL_UNITS, all: readonly Rotation[] | null = rotations): StormTableRow[] {
  return storms.map((s) => {
    const from = radar && rangeAzimuth(radar, s)
    const d = s.details
    const hail = d?.hail
    const tvs = hasTvs(s, rotations)
    const rank = Math.max(0, ...rotations.filter((r) => r.storm === s.id).map((r) => r.rank))
    const rotation = (): StormCell => {
      if (rank || tvs) return cell([rank || '', tvs ? 'TVS' : ''].filter(Boolean).join(' '), rank + (tvs ? 100 : 0))
      if (!all) return NONE
      // Rotation that is switched off is still rotation: it sorts after every strength on the map, and before the storms without any.
      return all.some((r) => r.storm === s.id) ? cell('not shown', 0.5) : cell('none', 0)
    }
    const cells: Record<StormColumn, StormCell> = {
      id: cell(s.id, s.id),
      // Sorted by what the cell says: 359.7 degrees reads 0, and belongs with north.
      bearing: from ? cell(`${Math.round(from.azimuthDeg) % 360}°`, Math.round(from.azimuthDeg) % 360) : NONE,
      distance: from ? cell(distance(from.rangeKm, units.distance, 0), from.rangeKm) : NONE,
      dbz: d ? cell(String(d.maxDbz), d.maxDbz) : NONE,
      top: d ? cell(`${Math.round(d.topKft * 1000).toLocaleString('en-US')}${d.topAtLeast ? '+' : ''} ft`,d.topKft + (d.topAtLeast ? 0.001 : 0)) : NONE,
      vil: d ? cell(String(d.vil), d.vil) : NONE,
      hail: hail ? cell(`${hail.chance}%`, hail.chance) : NONE,
      severe: hail ? cell(`${hail.severeChance}%`, hail.severeChance) : NONE,
      // "Under half an inch" is not a size. It keeps its word, and sorts just below that size.
      size: hail ? cell(hail.maxInches === 0 && !hail.under ? 'none' : hailSize(hail), hail.maxInches - (hail.under ? 0.001 : 0)) : NONE,
      // By the knots that the radar gave, in whatever unit the cell says them.
      movement: s.movement ? cell(s.movement.knots === 0 ? 'not moving' : `${Math.round(s.movement.fromDeg) % 360}° ${speed(s.movement.knots * MS_PER_KNOT, units.speed)}`, s.movement.knots) : NONE,
      rotation: rotation(),
    }
    return { storm: s, tvs, cells }
  })
}

/** Puts the rows in order by one column. Rows that are equal there keep the order they came in, and rows without a value go last. */
export function sortTable(rows: readonly StormTableRow[], sort: StormSort | null): StormTableRow[] {
  if (!sort) return [...rows]
  const order = (a: StormCell['value'], b: StormCell['value']): number => {
    if (a === null || b === null) return Number(a === null) - Number(b === null)
    const up = typeof a === 'string' || typeof b === 'string' ? String(a).localeCompare(String(b)) : a - b
    return sort.down ? -up : up
  }
  return rows.map((row, i) => ({ row, i })).sort((a, b) => order(a.row.cells[sort.column].value, b.row.cells[sort.column].value) || a.i - b.i).map(({ row }) => row)
}

/** A click on a heading: its usual order first, then the other way round, then back to the most dangerous first. */
export function nextSort(sort: StormSort | null, column: StormColumn): StormSort | null {
  const { down } = STORM_COLUMNS.find((c) => c.key === column)!
  if (sort?.column !== column) return { column, down }
  return sort.down === down ? { column, down: !down } : null
}

/** Said above the table, so that the order is never a guess. */
export function describeSort(sort: StormSort | null): string {
  if (!sort) return 'Most dangerous first, as in the list. Click a heading to sort by it.'
  const { said } = STORM_COLUMNS.find((c) => c.key === sort.column)!
  return `Sorted by ${said[0]}, ${said[sort.down ? 1 : 2]}.`
}
