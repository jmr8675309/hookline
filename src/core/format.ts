// How times, speeds, distances and heights are written on screen. Every place that shows one
// comes here, so that all of them write it the same way.

// Times. Each names its time zone, so that none can be taken for another zone's time.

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
  /**
   * The language and country whose way of writing a time and a date is used, as a BCP 47 tag
   * such as "en-US". Left out: the way of this computer, which is what the app always has.
   * Tests name one, so that they read the same on every computer.
   */
  locale?: string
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
 *
 * A change of the clock shows in every time and is seen at once. A move between two zones that
 * have the same time, as from Arizona to California in summer, changes only the name. Asking for
 * the name makes a formatter, so that is done once a minute at most.
 */
let kept: { offset: number; zone: string; askedMs: number; made: Map<string, Intl.DateTimeFormat> } | null = null
const ASK_ZONE_EVERY_MS = 60_000

function formatter(shape: keyof typeof SHAPES, now: Date, zone?: string, locale?: string): Intl.DateTimeFormat {
  const offset = now.getTimezoneOffset()
  const askedMs = performance.now()
  if (!kept || kept.offset !== offset || askedMs - kept.askedMs >= ASK_ZONE_EVERY_MS) {
    const own = new Intl.DateTimeFormat().resolvedOptions().timeZone
    kept = { offset, zone: own, askedMs, made: kept?.offset === offset && kept.zone === own ? kept.made : new Map() }
  }
  // The key only tells two days apart, so it is the same everywhere.
  const how = shape === 'key' ? 'en-CA' : (locale ?? [])
  const name = `${shape}|${zone ?? ''}|${how}`
  let made = kept.made.get(name)
  if (!made) kept.made.set(name, made = new Intl.DateTimeFormat(how, { ...SHAPES[shape], timeZone: zone }))
  return made
}

const two = (n: number) => String(n).padStart(2, '0')
/** 24 hours and two digits each, whatever this computer's own way of writing a time is. */
const utcTime = (then: Date, seconds: boolean) => `${two(then.getUTCHours())}:${two(then.getUTCMinutes())}${seconds ? `:${two(then.getUTCSeconds())}` : ''}`

/**
 * The parts of a time as it is written: its day if it needs one, the time of day, and the short
 * name of its zone. With `dated`, a time of today has its day as well.
 */
function written(ms: number, nowMs: number, { seconds = false, day = 'date', utc = false, zone: own, locale }: TimeStyle, dated = false): { day: string; time: string; zone: string } {
  const [then, now] = [new Date(ms), new Date(nowMs)]
  const zone = utc ? 'UTC' : own
  const of = (shape: keyof typeof SHAPES) => formatter(shape, now, zone, locale)
  // Someone reading a time without a date takes it for today, by the calendar on their wall.
  const today = of('key').format(then) === of('key').format(now) && (!utc || of('key').format(now) === formatter('key', now, own).format(now))
  return {
    day: today && day !== 'date-always' && !dated ? '' : `${of(day === 'date-always' ? 'date' : day).format(then)}${day === 'weekday' ? ' ' : ', '}`,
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
 * same one, and so is the day: "Dec 24, 8:26 PM to 8:30 PM EST". Across midnight each has its
 * day, also the one that is today: "Dec 24, 11:58 PM to Dec 25, 12:02 AM EST". Two times that are
 * written the same, or a start that is not known, give the one time.
 */
export function clockRange(fromMs: number, toMs: number, nowMs: number, style: TimeStyle = {}): string {
  const whole = clockTime(toMs, nowMs, style)
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || clockTime(fromMs, nowMs, style) === whole) return whole
  let [from, to] = [written(fromMs, nowMs, style), written(toMs, nowMs, style)]
  // A time of today has no day. Beside a time of another day it would be read as that day's.
  if (from.day !== to.day) [from, to] = [written(fromMs, nowMs, style, true), written(toMs, nowMs, style, true)]
  return `${from.day}${from.time}${from.zone === to.zone ? '' : ` ${from.zone}`} to ${from.day === to.day ? '' : to.day}${to.time} ${to.zone}`.trim()
}

// Speeds, distances and heights. The simple view always has miles, miles per hour and plain
// words. The full view has the units that were chosen for it.

export const SPEED_UNITS = ['mph', 'kt', 'm/s'] as const
export const DISTANCE_UNITS = ['mi', 'km', 'nmi'] as const
export type SpeedUnit = (typeof SPEED_UNITS)[number]
export type DistanceUnit = (typeof DISTANCE_UNITS)[number]
export interface Units { speed: SpeedUnit; distance: DistanceUnit }
/** What Hookline starts with, and what the simple view always has. */
export const USUAL_UNITS: Units = { speed: 'mph', distance: 'mi' }
/** The names in full, for a screen reader and for a pointer that rests on a short one. */
export const UNIT_WORDS: Record<SpeedUnit | DistanceUnit, string> = {
  mph: 'miles per hour', kt: 'knots', 'm/s': 'meters per second', mi: 'miles', km: 'kilometers', nmi: 'nautical miles',
}

/** The units in something that was saved, or null when it is not a choice of units. */
export function readUnits(saved: unknown): Units | null {
  const { speed, distance } = (saved ?? {}) as { [K in keyof Units]?: unknown }
  const [s, d] = [SPEED_UNITS.find((u) => u === speed), DISTANCE_UNITS.find((u) => u === distance)]
  return s && d ? { speed: s, distance: d } : null
}

// Exact by definition: NIST Special Publication 811 (2008), appendix B.8.
// 1 mile = 1609.344 m, 1 nautical mile = 1852 m, 1 foot = 0.3048 m. A knot is one nautical mile per hour.
const M_PER_MILE = 1609.344
const M_PER_NAUTICAL_MILE = 1852
const M_PER_FOOT = 0.3048
const PER_MS: Record<SpeedUnit, number> = { mph: 3600 / M_PER_MILE, kt: 3600 / M_PER_NAUTICAL_MILE, 'm/s': 1 }
const PER_KM: Record<DistanceUnit, number> = { mi: 1000 / M_PER_MILE, km: 1, nmi: 1000 / M_PER_NAUTICAL_MILE }
export const MS_PER_KNOT = M_PER_NAUTICAL_MILE / 3600
const MS_PER: Record<SpeedUnit, number> = { mph: M_PER_MILE / 3600, kt: MS_PER_KNOT, 'm/s': 1 }
const FEET_PER_KM = 1000 / M_PER_FOOT

/** A speed in meters per second as a number of another unit. */
export const speedIn = (ms: number, unit: SpeedUnit): number => ms * PER_MS[unit]
/** A number of another unit as a speed in meters per second. */
export const speedFrom = (value: number, unit: SpeedUnit): number => value * MS_PER[unit]
/** A distance in kilometers as a number of another unit. */
export const distanceIn = (km: number, unit: DistanceUnit): number => km * PER_KM[unit]

/**
 * A speed with its unit: "45 mph", "39 kt", "20.0 m/s". Whole miles per hour and knots. Meters
 * per second keep a decimal, because the radar measures wind in halves of one.
 */
export function speed(ms: number, unit: SpeedUnit): string {
  const text = speedIn(ms, unit).toFixed(unit === 'm/s' ? 1 : 0)
  return `${Number(text) === 0 ? text.replace('-', '') : text} ${unit}`
}

/** A distance with its unit: "12.4 mi", "20.0 km", "10.8 nmi". */
export const distance = (km: number, unit: DistanceUnit, decimals = 1): string => `${distanceIn(km, unit).toFixed(decimals)} ${unit}`

/** A height in feet, with a comma in the thousands: "38,400 ft". */
export const feet = (ft: number): string => `${Math.round(ft).toLocaleString('en-US')} ft`
/** The height of the middle of a beam, given in kilometers, to the nearest hundred feet. The beam itself is far wider than that. */
export const beamHeight = (km: number): string => feet(Math.round((km * FEET_PER_KM) / 100) * 100)

const POINTS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest']
/** Where something goes that comes from `fromDeg`, as one of eight words. */
export const toward = (fromDeg: number): string => POINTS[Math.round(((fromDeg + 180) % 360) / 45) % 8]!

/**
 * How something moves. Without a unit, in plain words that say where it goes: "northeast at 40 mph".
 * With one, as the radar reports it and as a forecaster writes it, where it comes from in degrees:
 * "from 250° at 35 kt".
 */
export function movement(fromDeg: number, ms: number, unit?: SpeedUnit): string {
  if (!unit) return `${toward(fromDeg)} at ${speed(ms, 'mph')}`
  return `from ${((Math.round(fromDeg) % 360) + 360) % 360}° at ${speed(ms, unit)}`
}
