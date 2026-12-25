import type { Movement } from '../level3/storms'

/** Exact by definition: NIST Special Publication 811 (2008), appendix B. */
const MS_PER_KNOT = 1852 / 3600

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

/** How many storms an average is made of. Null when the scan does not say. */
const stormCount = (scan: ScanMotion | null): number | null => (scan?.storms ? Object.keys(scan.storms).length : null)
const storms = (n: number | null): string => (n === null ? 'all storms' : n === 1 ? '1 storm' : `${n} storms`)
/** The simple view does not use the radar's codes for storms. */
const stormWords = (id: string, simple: boolean): string => (simple ? 'the storm you chose' : `storm ${id}`)

/**
 * What a map says was taken out of its picture: the movement, and whose it is. With the average,
 * the movement stays in front, where it has always been read.
 */
export function describeTaken(choice: MotionChoice, taken: Motion, scan: ScanMotion | null, simple: boolean): string {
  if (choice.by === 'average') return `${describeMotion(taken)}, average of ${storms(stormCount(scan))}`
  return `${choice.by === 'typed' ? 'typed by you' : stormWords(choice.id, simple)}, ${describeMotion(taken)}`
}

/**
 * What the Storms panel says about the choice. `name` is the picture's name in the view, `now`
 * the movements of the newest scan. On a past scan each scan has its own, so none is named.
 */
export function describeChoice(choice: MotionChoice, now: ScanMotion | null, { name, simple, past }: { name: string; simple: boolean; past: boolean }): string {
  if (choice.by === 'typed') return `${name} takes out the movement you typed, ${describeMotion(choice.motion)}.`
  const of = choice.by === 'storm' ? `the movement of ${stormWords(choice.id, simple)}` : `the average movement of ${storms(past ? null : stormCount(now))}`
  if (past) return `${name} takes out ${of}, as it was at the time of each scan.`
  const taken = chosenMotion(choice, now)
  if (taken) return `${name} takes out ${of}, ${describeMotion(taken)}.`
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
 * Whether the chosen storm is over: the radar has reported, and does not track it any more.
 * With a problem its data may only be late, as in the list of storms.
 */
export function isOver(choice: MotionChoice, status: { loading: boolean; problem: string | null; storms: readonly { id: string }[] }): boolean {
  return choice.by === 'storm' && !status.loading && !status.problem && !status.storms.some((s) => s.id === choice.id)
}

/** No storm moves anywhere near as fast. This is only there to catch a slip of the finger, and comes from no standard. */
export const MAX_TYPED_KNOTS = 200

/**
 * A typed movement: the direction a storm comes from in degrees, as with wind, and its speed in
 * knots. That is how the radar's own storm table gives it. A sentence when it cannot be used.
 */
export function readTyped(fromDeg: string, knots: string): Motion | string {
  const number = (text: string): number => (/^\d+(\.\d+)?$/.test(text.trim()) ? Number(text.trim()) : NaN)
  const [from, speed] = [number(fromDeg), number(knots)]
  if (!(from >= 0 && from <= 360)) return 'Type the direction it comes from, from 0 to 360 degrees.'
  if (!(speed >= 0 && speed <= MAX_TYPED_KNOTS)) return `Type its speed, from 0 to ${MAX_TYPED_KNOTS} knots.`
  return motionOf({ fromDeg: from % 360, knots: speed })
}

const POINTS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']
/** Exact by definition: NIST Special Publication 811 (2008), appendix B. */
const MPH = 2.236936

/** Where the storms go, as opposed to where they come from. */
export function describeMotion({ fromDeg, ms }: Motion): string {
  const mph = Math.round(ms * MPH)
  return mph < 1 ? 'hardly moving' : `${POINTS[Math.round(((fromDeg + 180) % 360) / 45) % 8]} at ${mph} mph`
}
