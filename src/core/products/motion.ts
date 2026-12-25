import { movement, MS_PER_KNOT, speed, speedFrom, speedIn, UNIT_WORDS, type SpeedUnit } from '../format'
import type { Movement } from '../level3/storms'

/** Where storms come from, and how fast. */
export interface Motion { fromDeg: number; ms: number }

/** How the storms moved at one scan: their average, and each storm by the radar's code for it. */
export interface ScanMotion extends Motion { storms: Record<string, Motion> }

/**
 * Whose movement storm-relative velocity takes out: the average of all storms, one storm's, or
 * one that was typed. A storm is known by the radar's code for it, which does not last, so the
 * choice is never saved.
 */
export type MotionChoice = { by: 'average' } | { by: 'storm'; id: string } | { by: 'typed'; motion: Motion }
export const AVERAGE: MotionChoice = { by: 'average' }

export const motionOf = ({ fromDeg, knots }: Movement): Motion => ({ fromDeg, ms: knots * MS_PER_KNOT })

/**
 * The average of all storms, as arrows added up. This is also what the radar's own
 * storm-relative velocity uses: NWS document 2620003, storm relative mean radial velocity.
 */
export function averageMotion(movements: readonly (Movement | null)[]): Motion | null {
  const known = movements.filter((m) => m !== null)
  if (known.length === 0) return null
  const mean = (part: (rad: number) => number) => known.reduce((sum, m) => sum + part((m.fromDeg * Math.PI) / 180) * m.knots, 0) / known.length
  const [east, north] = [mean(Math.sin), mean(Math.cos)]
  return { fromDeg: ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360, ms: Math.hypot(east, north) * MS_PER_KNOT }
}

/** The average, and beside it the movement of every storm that has one. `ids` names the storms in the same order. Null when no storm has one. */
export function scanMotion(movements: readonly (Movement | null)[], ids: readonly string[] = []): ScanMotion | null {
  const average = averageMotion(movements)
  if (!average) return null
  const storms: Record<string, Motion> = {}
  movements.forEach((m, i) => { if (m && ids[i] !== undefined) storms[ids[i]!] = motionOf(m) })
  return { ...average, storms }
}

/** One storm's own movement at a scan. Null when the radar gave none for it then. */
const ofStorm = (scan: ScanMotion, id: string): Motion | null => (scan.storms && Object.hasOwn(scan.storms, id) ? scan.storms[id]! : null)

/**
 * The movement to take out of one scan. Null when there is none to take: no storm had a movement
 * then, or the chosen storm had none. Nothing stands in for a chosen storm, or the picture would
 * show another movement than the one asked for.
 */
export function chosenMotion(choice: MotionChoice, scan: ScanMotion | null): Motion | null {
  if (choice.by === 'typed') return choice.motion
  if (!scan) return null
  return choice.by === 'storm' ? ofStorm(scan, choice.id) : scan
}

/**
 * Whether a chosen storm is still the same storm in an older scan. A code is a letter and a digit,
 * so there are only 260, and the radar gives one that is free again to a new storm. A storm that
 * it cannot match to one of the scan before is new and has no movement yet (Johnson and others
 * 1998, "The Storm Cell Identification and Tracking Algorithm", Weather and Forecasting 13,
 * pages 263 to 276; the radar's tracks give it none then, see `TrackRow`). So the code must have
 * a movement in every scan between: one without it means that the code may have named another
 * storm before. This rule is Hookline's own.
 *
 * `newestFirst`: the scans after the older one, from the newest back. False when the storm cannot
 * be followed through them, and undefined while a scan that could still break the row is not known.
 */
export function followedBack(id: string, newestFirst: readonly (ScanMotion | null | undefined)[]): boolean | undefined {
  for (const scan of newestFirst) {
    if (scan === undefined) return undefined
    if (!scan || !ofStorm(scan, id)) return false
  }
  return true
}

/** How many storms an average is made of. Null when the scan does not say. */
const stormCount = (scan: ScanMotion | null): number | null => (scan?.storms ? Object.keys(scan.storms).length : null)
const storms = (n: number | null): string => (n === null ? 'all storms' : n === 1 ? '1 storm' : `${n} storms`)
/** The simple view does not use the radar's codes for storms. */
const stormWords = (id: string, simple: boolean): string => (simple ? 'the storm you chose' : `storm ${id}`)

/**
 * What a map says was taken out of its picture: the movement, and whose it is. With the average,
 * the movement stays in front, where it has always been read.
 */
export function describeTaken(choice: MotionChoice, taken: Motion, scan: ScanMotion | null, simple: boolean, unit: SpeedUnit = 'mph'): string {
  const moving = describeMotion(taken, simple ? undefined : unit)
  if (choice.by === 'average') return `${moving}, average of ${storms(stormCount(scan))}`
  return `${choice.by === 'typed' ? 'typed by you' : stormWords(choice.id, simple)}, ${moving}`
}

/**
 * What the Storms panel says about the choice. `name` is the picture's name in the view, `now`
 * the movements of the newest scan. On a past scan each scan has its own, so none is named.
 * `unit`: the one that the full view gives speeds in. The simple view has its plain words.
 */
export function describeChoice(choice: MotionChoice, now: ScanMotion | null, { name, simple, past, unit = 'mph' }: { name: string; simple: boolean; past: boolean; unit?: SpeedUnit }): string {
  const moving = (motion: Motion): string => describeMotion(motion, simple ? undefined : unit)
  if (choice.by === 'typed') return `${name} takes out the movement you typed, ${moving(choice.motion)}.`
  const of = choice.by === 'storm' ? `the movement of ${stormWords(choice.id, simple)}` : `the average movement of ${storms(past ? null : stormCount(now))}`
  if (past) return `${name} takes out ${of}, as it was at the time of each scan.`
  const taken = chosenMotion(choice, now)
  if (taken) return `${name} takes out ${of}, ${moving(taken)}.`
  return `${name} takes out ${of}. The radar gives none ${choice.by === 'storm' ? 'for it ' : ''}right now.`
}

/**
 * Said on a map in place of the picture, when the chosen storm has no movement in its scan.
 * It also says where to go back to the average.
 */
export function describeNone(choice: MotionChoice, simple: boolean, newest: boolean): string {
  const storm = choice.by === 'storm' ? stormWords(choice.id, simple) : 'the storms'
  return `The radar ${newest ? 'gives' : 'gave'} no movement for ${storm} ${newest ? 'right now' : 'at this scan'}, so this picture cannot be made. Under Storms you can take out the average instead.`
}

/**
 * Said on a map in place of the picture, when the chosen storm cannot be followed back to its scan.
 * The code may have a movement there, but nothing says that it was this storm's. It does not say
 * why: a scan in between has no movement for the code either when the radar gave it none or when
 * that scan's file of storm tracks is missing, and Hookline cannot tell the two apart.
 */
export function describeLost(choice: MotionChoice, simple: boolean): string {
  const storm = choice.by === 'storm' ? stormWords(choice.id, simple) : 'the storms'
  return `${storm[0]!.toUpperCase()}${storm.slice(1)} cannot be followed back to this scan, so this picture cannot be made. Under Storms you can take out the average instead.`
}

/**
 * Whether the chosen storm is over: the radar has reported, and does not track it any more.
 * With a problem its data may only be late, as in the list of storms.
 */
export function isOver(choice: MotionChoice, status: { loading: boolean; problem: string | null; storms: readonly { id: string }[] }): boolean {
  return choice.by === 'storm' && !status.loading && !status.problem && !status.storms.some((s) => s.id === choice.id)
}

/** No storm moves anywhere near as fast. This is only there to catch a slip of the finger, and comes from no standard. */
export const MAX_TYPED_KNOTS = 200

/** The same limit as whole numbers of a unit, rounded down: 230 miles per hour, 102 meters per second. */
export const maxTyped = (unit: SpeedUnit): number => Math.floor(Number(speedIn(MAX_TYPED_KNOTS * MS_PER_KNOT, unit).toFixed(6)))

/** A number as someone types it: digits, and a point with more digits. NaN for anything else. */
const typedNumber = (text: string): number => (/^\d+(\.\d+)?$/.test(text.trim()) ? Number(text.trim()) : NaN)

/**
 * A typed movement: the direction a storm comes from in degrees, as with wind, and its speed in
 * `unit`. Knots are how the radar's own storm table gives it. A sentence when it cannot be used.
 */
export function readTyped(fromDeg: string, speed: string, unit: SpeedUnit = 'kt'): Motion | string {
  const [from, fast] = [typedNumber(fromDeg), typedNumber(speed)]
  if (!(from >= 0 && from <= 360)) return 'Type the direction it comes from, from 0 to 360 degrees.'
  if (!(fast >= 0 && fast <= maxTyped(unit))) return `Type its speed, from 0 to ${maxTyped(unit)} ${UNIT_WORDS[unit]}.`
  return { fromDeg: from % 360, ms: speedFrom(fast, unit) }
}

/**
 * A typed speed in another unit, for the box it was typed in when the unit of speeds changes: to
 * a tenth, which is finer than anyone types a storm's speed. What is not a number stays as it is.
 * The caller keeps what was really typed with its unit, so going back to that unit shows it again
 * and nothing drifts.
 */
export function typedIn(text: string, from: SpeedUnit, to: SpeedUnit): string {
  const typed = typedNumber(text)
  return from === to || Number.isNaN(typed) ? text : String(Number(speedIn(speedFrom(typed, from), to).toFixed(1)))
}

/**
 * Without a unit, in plain words: where the storms go, as opposed to where they come from. With
 * one, as the full view writes it: where they come from in degrees, and how fast in that unit.
 */
export function describeMotion({ fromDeg, ms }: Motion, unit?: SpeedUnit): string {
  return isStill(ms, unit) ? 'hardly moving' : movement(fromDeg, ms, unit)
}

/**
 * Whether a movement is too slow to give a speed for: under half a mile per hour, whatever the
 * unit, and also when the speed would be written as zero in that unit. Knots are written whole,
 * and half a knot is more than half a mile per hour, so "at 0 kt" would be read otherwise.
 * The limit is Hookline's own choice.
 */
function isStill(ms: number, unit?: SpeedUnit): boolean {
  return Math.round(speedIn(ms, 'mph')) < 1 || (unit !== undefined && Number.parseFloat(speed(ms, unit)) === 0)
}
