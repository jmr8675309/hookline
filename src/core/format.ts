// How times are written on screen. Every place that shows one comes here, so that all of them
// name their time zone and none can be taken for another zone's time.

/**
 * What says which day a time belongs to:
 * - `date`: "Dec 24, " before a time that is not today. This is the usual one.
 * - `weekday`: "Thu " before a time that is not today, for times a few days away at most.
 * - `weekday-date`: "Thu, Dec 24, " before a time that is not today.
 * - `date-always`: "Dec 24, " before every time.
 * - `none`: never a day.
 */
export type DayStyle = 'date' | 'weekday' | 'weekday-date' | 'date-always' | 'none'

export interface TimeStyle {
  /** With seconds, for the time of a scan. */
  seconds?: boolean
  day?: DayStyle
  /**
   * The zone to write the time in, by its IANA name. Left out: the zone of this computer.
   * Tests name one, so that they read the same on every computer.
   */
  zone?: string
}

const DAYS = {
  date: { month: 'short', day: 'numeric' },
  weekday: { weekday: 'short' },
  'weekday-date': { weekday: 'short', month: 'short', day: 'numeric' },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>
const TIME = { hour: 'numeric', minute: '2-digit' } as const
const SHAPES = {
  ...DAYS,
  time: TIME,
  seconds: { ...TIME, second: '2-digit' },
  zone: { timeZoneName: 'short' },
  // Year, month and day in one fixed order, only for telling two days apart.
  key: { year: 'numeric', month: '2-digit', day: '2-digit' },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>

/**
 * Making a formatter takes far longer than using one, and every heading needs several, so they
 * are kept. A formatter keeps the time zone it was made in, so all are made again when the
 * computer's zone changes.
 */
let kept: { offset: number; made: Map<string, Intl.DateTimeFormat> } | null = null

function formatter(shape: keyof typeof SHAPES, now: Date, zone?: string): Intl.DateTimeFormat {
  const offset = now.getTimezoneOffset()
  if (kept?.offset !== offset) kept = { offset, made: new Map() }
  const name = `${shape}|${zone ?? ''}`
  let made = kept.made.get(name)
  if (!made) kept.made.set(name, made = new Intl.DateTimeFormat(shape === 'key' ? 'en-CA' : [], { ...SHAPES[shape], timeZone: zone }))
  return made
}

/** The parts of a time as it is written: its day if it needs one, the time of day, and the short name of its zone. */
function written(ms: number, nowMs: number, { seconds = false, day = 'date', zone }: TimeStyle): { day: string; time: string; zone: string } {
  const [then, now] = [new Date(ms), new Date(nowMs)]
  const of = (shape: keyof typeof SHAPES) => formatter(shape, now, zone)
  const today = of('key').format(then) === of('key').format(now)
  const shape = day === 'date-always' ? 'date' : day
  return {
    day: shape === 'none' || (today && day !== 'date-always') ? '' : `${of(shape).format(then)}${shape === 'weekday' ? ' ' : ', '}`,
    time: of(seconds ? 'seconds' : 'time').format(then),
    zone: of('zone').formatToParts(then).find((part) => part.type === 'timeZoneName')?.value ?? '',
  }
}

/**
 * A time of day with the short name of its zone, as this computer writes them: "8:30 PM EST".
 * With its date when that is not today, or as `day` says. Nothing for a time that is not known.
 */
export function clockTime(ms: number, nowMs: number, style: TimeStyle = {}): string {
  if (!Number.isFinite(ms)) return ''
  const { day, time, zone } = written(ms, nowMs, style)
  return `${day}${time} ${zone}`.trim()
}

/**
 * From one time to another: "8:26 PM to 8:30 PM EST". The zone is said once where both have the
 * same one. Two times that are written the same, or a start that is not known, give the one time.
 */
export function clockRange(fromMs: number, toMs: number, nowMs: number, style: TimeStyle = {}): string {
  const to = clockTime(toMs, nowMs, style)
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || clockTime(fromMs, nowMs, style) === to) return to
  const from = written(fromMs, nowMs, style)
  const sameZone = from.zone === written(toMs, nowMs, style).zone
  return `${from.day}${from.time}${sameZone ? '' : ` ${from.zone}`} to ${to}`
}
