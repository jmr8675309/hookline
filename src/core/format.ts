// How times are written on screen. Every place that shows one comes here, so that all of them
// name their time zone and none can be taken for another zone's time.

/**
 * What says which day a time belongs to:
 * - `date`: "Dec 24, " before a time that is not today. This is the usual one.
 * - `weekday`: "Thu " before a time that is not today, for times a few days away at most.
 * - `weekday-date`: "Thu, Dec 24, " before a time that is not today.
 * - `date-always`: "Dec 24, " before every time.
 */
export type DayStyle = 'date' | 'weekday' | 'weekday-date' | 'date-always'

export interface TimeStyle {
  /** With seconds, for the time of a scan. */
  seconds?: boolean
  day?: DayStyle
  /**
   * In UTC, as radar work is logged, and always written the same way: "02:30 UTC". Such a time
   * has its date wherever that is not today's date both in UTC and on this computer, since in the
   * evening in America it is already tomorrow in UTC.
   */
  utc?: boolean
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

const two = (n: number) => String(n).padStart(2, '0')
/** 24 hours and two digits each, whatever this computer's own way of writing a time is. */
const utcTime = (then: Date, seconds: boolean) => `${two(then.getUTCHours())}:${two(then.getUTCMinutes())}${seconds ? `:${two(then.getUTCSeconds())}` : ''}`

/** The parts of a time as it is written: its day if it needs one, the time of day, and the short name of its zone. */
function written(ms: number, nowMs: number, { seconds = false, day = 'date', utc = false, zone: own }: TimeStyle): { day: string; time: string; zone: string } {
  const [then, now] = [new Date(ms), new Date(nowMs)]
  const zone = utc ? 'UTC' : own
  const of = (shape: keyof typeof SHAPES) => formatter(shape, now, zone)
  // Someone reading a time without a date takes it for today, by the calendar on their wall.
  const today = of('key').format(then) === of('key').format(now) && (!utc || of('key').format(now) === formatter('key', now, own).format(now))
  return {
    day: today && day !== 'date-always' ? '' : `${of(day === 'date-always' ? 'date' : day).format(then)}${day === 'weekday' ? ' ' : ', '}`,
    time: utc ? utcTime(then, seconds) : of(seconds ? 'seconds' : 'time').format(then),
    zone: utc ? 'UTC' : (of('zone').formatToParts(then).find((part) => part.type === 'timeZoneName')?.value ?? ''),
  }
}

/**
 * A time of day with the short name of its zone, as this computer writes them: "8:30 PM EST",
 * or in UTC: "01:30 UTC". With its date when that is not today, or as `day` says. Nothing for a
 * time that is not known.
 */
export function clockTime(ms: number, nowMs: number, style: TimeStyle = {}): string {
  if (!Number.isFinite(ms)) return ''
  const { day, time, zone } = written(ms, nowMs, style)
  return `${day}${time} ${zone}`.trim()
}

/**
 * From one time to another: "8:26 PM to 8:30 PM EST". The zone is said once where both have the
 * same one, and so is the day: "Dec 24, 8:26 PM to 8:30 PM EST". Two times that are written the
 * same, or a start that is not known, give the one time.
 */
export function clockRange(fromMs: number, toMs: number, nowMs: number, style: TimeStyle = {}): string {
  const whole = clockTime(toMs, nowMs, style)
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || clockTime(fromMs, nowMs, style) === whole) return whole
  const [from, to] = [written(fromMs, nowMs, style), written(toMs, nowMs, style)]
  return `${from.day}${from.time}${from.zone === to.zone ? '' : ` ${from.zone}`} to ${from.day === to.day ? '' : to.day}${to.time} ${to.zone}`.trim()
}
