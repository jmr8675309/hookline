import { afterEach, describe, expect, it, vi } from 'vitest'
import { beamHeight, clockRange, clockTime, distance, distanceIn, DISTANCE_UNITS, feet, movement, MS_PER_KNOT, readUnits, speed, speedFrom, speedIn, SPEED_UNITS, toward, UNIT_WORDS, USUAL_UNITS, type DayStyle, type TimeStyle } from '../src/core/format'

afterEach(() => void vi.restoreAllMocks())

const HOUR = 3_600_000
const MIN = 60_000
/** 8:30:15 in the evening of 24 December in New York, which is 01:30:15 on the 25th in UTC. */
const EVENING = Date.UTC(2026, 11, 25, 1, 30, 15)
/**
 * A computer in New York that writes as the United States do. The tests that say a time to the
 * letter name both, so that they read the same wherever they run.
 */
const US = 'en-US'
const NEW_YORK = { zone: 'America/New_York', locale: US } as const
/** Between the time and "PM" some versions of the computer's own tables have a narrow space, and some a plain one. */
const plain = (text: string) => text.replace(/\u202f/g, ' ')
/** The short name of a zone at a time, asked for on its own, as this computer writes it. Of this computer's zone when none is named. */
const zoneOf = (ms: number, zone?: string) => new Intl.DateTimeFormat([], { timeZoneName: 'short', timeZone: zone }).formatToParts(ms).find((p) => p.type === 'timeZoneName')!.value
/** A time as this computer writes it, in its own zone or in another. */
const local = (ms: number, options: Intl.DateTimeFormatOptions) => new Date(ms).toLocaleString([], options)
const TIME = { hour: 'numeric', minute: '2-digit' } as const
const DATE = { month: 'short', day: 'numeric' } as const

describe('a time on screen', () => {
  it('names its zone', () => {
    expect(plain(clockTime(EVENING, EVENING, NEW_YORK))).toBe('8:30 PM EST')
    expect(plain(clockTime(EVENING, EVENING, { zone: 'America/Chicago', locale: US }))).toBe('7:30 PM CST')
    expect(plain(clockTime(EVENING, EVENING, { zone: 'America/Denver', locale: US }))).toBe('6:30 PM MST')
    // Summer time has another name.
    const july = Date.UTC(2026, 6, 4, 18, 5)
    expect(plain(clockTime(july, july, NEW_YORK))).toBe('2:05 PM EDT')
  })

  it('is written in the way of this computer when no other way is asked for', () => {
    // Whether that is 8:30 PM or 20:30, EST or GMT-5, Dec 24 or 24 Dec is the computer's own choice. The zone is always there.
    const july = Date.UTC(2026, 6, 4, 18, 5)
    const zones = ['America/New_York', 'America/Chicago', 'America/Denver']
    for (const zone of zones) {
      for (const ms of [EVENING, july]) expect(clockTime(ms, ms, { zone })).toBe(`${local(ms, { ...TIME, timeZone: zone })} ${zoneOf(ms, zone)}`)
      expect(zoneOf(EVENING, zone)).not.toBe('')
      expect(zoneOf(EVENING, zone)).not.toBe(zoneOf(july, zone))
      const before = EVENING - 30 * HOUR
      expect(clockTime(before, EVENING, { zone, seconds: true })).toBe(`${local(before, { ...DATE, timeZone: zone })}, ${local(before, { ...TIME, second: '2-digit', timeZone: zone })} ${zoneOf(before, zone)}`)
      expect(clockTime(before, EVENING, { zone, day: 'weekday-date' })).toBe(`${local(before, { weekday: 'short', ...DATE, timeZone: zone })}, ${local(before, { ...TIME, timeZone: zone })} ${zoneOf(before, zone)}`)
      expect(clockTime(before, EVENING, { zone, day: 'weekday' })).toBe(`${local(before, { weekday: 'short', timeZone: zone })} ${local(before, { ...TIME, timeZone: zone })} ${zoneOf(before, zone)}`)
    }
    // Three zones, three names.
    expect(new Set(zones.map((zone) => zoneOf(EVENING, zone))).size).toBe(3)
    // A time in UTC is the same everywhere, but its date is written as this computer writes one.
    expect(clockTime(EVENING, EVENING, { zone: 'America/New_York', utc: true })).toBe(`${local(EVENING, { ...DATE, timeZone: 'UTC' })}, 01:30 UTC`)
    // And one way of writing does not leak into another.
    expect(plain(clockTime(EVENING, EVENING, NEW_YORK))).toBe('8:30 PM EST')
    expect(clockTime(EVENING, EVENING, { zone: 'America/New_York', locale: 'en-GB' })).toBe('20:30 GMT-5')
    expect(clockTime(EVENING, EVENING, { zone: 'America/New_York' })).toBe(`${local(EVENING, { ...TIME, timeZone: 'America/New_York' })} ${zoneOf(EVENING, 'America/New_York')}`)
  })

  it('names the zone of this computer when none is asked for', () => {
    const now = new Date(2026, 4, 20, 15, 30).getTime()
    expect(zoneOf(now)).not.toBe('')
    expect(clockTime(now - 2 * HOUR, now)).toBe(`${local(now - 2 * HOUR, TIME)} ${zoneOf(now - 2 * HOUR)}`)
  })

  it('has seconds for the time of a scan', () => {
    expect(plain(clockTime(EVENING, EVENING, { ...NEW_YORK, seconds: true }))).toBe('8:30:15 PM EST')
  })

  it('has no date today, and one on any other day', () => {
    const now = new Date(2026, 4, 20, 15, 30).getTime()
    const before = now - 30 * HOUR
    expect(clockTime(before, now)).toBe(`${local(before, DATE)}, ${local(before, TIME)} ${zoneOf(before)}`)
    expect(clockTime(before, now)).not.toBe(clockTime(before, before))
    // A minute before midnight is yesterday, however little time has passed.
    const midnight = new Date(2026, 4, 20).getTime()
    expect(clockTime(midnight - MIN, midnight + MIN)).toBe(`${local(midnight - MIN, DATE)}, ${local(midnight - MIN, TIME)} ${zoneOf(midnight - MIN)}`)
    // The day is that of the zone the time is written in: 01:30 UTC on the 24th is still the 23rd in New York.
    expect(plain(clockTime(EVENING - 24 * HOUR, EVENING, NEW_YORK))).toBe('Dec 23, 8:30 PM EST')
  })

  it('gets the day it is asked for', () => {
    const yesterday = EVENING - 24 * HOUR // Wednesday the 23rd.
    const said = (ms: number, day: DayStyle) => plain(clockTime(ms, EVENING, { ...NEW_YORK, day }))
    expect(said(EVENING, 'date-always')).toBe('Dec 24, 8:30 PM EST')
    expect(said(yesterday, 'date-always')).toBe('Dec 23, 8:30 PM EST')
    expect(said(yesterday, 'date')).toBe('Dec 23, 8:30 PM EST')
    expect(said(yesterday, 'weekday')).toBe('Wed 8:30 PM EST')
    expect(said(yesterday, 'weekday-date')).toBe('Wed, Dec 23, 8:30 PM EST')
    for (const day of ['weekday', 'weekday-date', 'date'] as const) expect(said(EVENING, day)).toBe('8:30 PM EST')
  })

  it('says nothing for a time that is not known, and does not throw', () => {
    expect(clockTime(NaN, EVENING)).toBe('')
    expect(clockTime(Infinity, EVENING)).toBe('')
    expect(clockTime(-Infinity, EVENING)).toBe('')
  })

  it('does not make a new formatter for every time', () => {
    const now = new Date(2026, 4, 20, 15, 30).getTime()
    clockTime(now, now) // They may still have to be made.
    clockTime(now - 30 * HOUR, now)
    const started = performance.now()
    const clock = vi.spyOn(performance, 'now').mockReturnValue(started)
    const made = vi.spyOn(Intl, 'DateTimeFormat')
    const toLocale = vi.spyOn(Date.prototype, 'toLocaleString')
    for (let i = 0; i < 144; i++) clockTime(now - i * HOUR, now)
    expect(made).not.toHaveBeenCalled()
    expect(toLocale).not.toHaveBeenCalled()
    // Once a minute one is made to ask which zone the computer is in, and no other.
    clock.mockReturnValue(started + 61_000)
    for (let i = 0; i < 144; i++) clockTime(now - i * HOUR, now)
    expect(made).toHaveBeenCalledTimes(1)
    expect(made).toHaveBeenCalledWith()
  })
})

describe('a computer that is taken to another time zone', () => {
  const zoneNow = () => new Intl.DateTimeFormat().resolvedOptions().timeZone
  const [own, set] = [zoneNow(), process.env['TZ']]
  afterEach(() => {
    // Taking the name away again does not bring the zone back, so it is first set to what it was.
    process.env['TZ'] = own
    if (set === undefined) delete process.env['TZ']
  })

  it('names the new zone within a minute, also where the clock stays as it was', async () => {
    // In summer Arizona and California have the same time under two names. 8:30 in the evening of 3 July in both.
    const july = Date.UTC(2026, 6, 4, 3, 30)
    vi.resetModules() // What is kept for the other tests does not see this move.
    const moved = await import('../src/core/format')
    const said = (style: TimeStyle = {}) => plain(moved.clockTime(july, july, { locale: US, ...style }))
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000)
    process.env['TZ'] = 'America/Phoenix'
    expect(zoneNow()).toBe('America/Phoenix')
    expect(said()).toBe('8:30 PM MST')
    process.env['TZ'] = 'America/Los_Angeles'
    expect(new Date(july).getTimezoneOffset()).toBe(420) // Seven hours behind UTC, as before.
    clock.mockReturnValue(1000 + 61_000)
    expect(said()).toBe('8:30 PM PDT')
    expect(said({ seconds: true, day: 'date-always' })).toBe('Jul 3, 8:30:00 PM PDT')
    // A move to a zone with another time is seen at once.
    process.env['TZ'] = 'America/New_York'
    expect(said()).toBe('11:30 PM EDT')
    expect(said({ zone: 'America/Los_Angeles' })).toBe('8:30 PM PDT')
  })
})

describe('a time in UTC', () => {
  /** A computer in New York, on the evening of the 24th. */
  const utc = { ...NEW_YORK, utc: true } as const
  const NOON = Date.UTC(2026, 11, 24, 17)

  it('is written the same way on every computer, with two digits each and 24 hours', () => {
    expect(clockTime(NOON + 5 * MIN, NOON + 6 * MIN, utc)).toBe('17:05 UTC')
    expect(clockTime(NOON + 5 * MIN + 7000, NOON + 6 * MIN, { ...utc, seconds: true })).toBe('17:05:07 UTC')
    expect(clockTime(Date.UTC(2026, 11, 24, 9, 3, 4), NOON, { ...utc, seconds: true })).toBe('09:03:04 UTC')
    // Whatever the zone of the computer, and however it writes its own times.
    for (const zone of ['Asia/Tokyo', 'Pacific/Honolulu', 'Europe/Berlin', 'UTC']) {
      expect(clockTime(NOON, NOON, { utc: true, zone, locale: US, day: 'date-always' })).toBe('Dec 24, 17:00 UTC')
      for (const locale of ['en-GB', 'de-DE', 'ja-JP', 'ar-EG', undefined]) expect(clockTime(NOON, NOON, { utc: true, zone, locale, day: 'date-always' })).toMatch(/, 17:00 UTC$/)
    }
    expect(clockTime(NOON, NOON, { utc: true })).toMatch(/17:00 UTC$/)
  })

  it('has its date where that differs from the date on this computer', () => {
    // 8:30 in the evening of the 24th in New York is already the 25th in UTC.
    expect(plain(clockTime(EVENING, EVENING, NEW_YORK))).toBe('8:30 PM EST')
    expect(clockTime(EVENING, EVENING, utc)).toBe('Dec 25, 01:30 UTC')
    expect(clockTime(EVENING, EVENING, { ...utc, seconds: true })).toBe('Dec 25, 01:30:15 UTC')
    // The same moment read in Tokyo, where it is the 25th as well, needs none.
    expect(clockTime(EVENING, EVENING, { utc: true, zone: 'Asia/Tokyo' })).toBe('01:30 UTC')
    // At noon in New York both calendars say the 24th.
    expect(clockTime(NOON, NOON, utc)).toBe('17:00 UTC')
  })

  it('has its date on any other day, by the UTC calendar', () => {
    // 23:00 UTC on the 23rd, read at noon on the 24th: 6 in the evening of the 23rd in New York.
    const before = Date.UTC(2026, 11, 23, 23)
    expect(clockTime(before, NOON, utc)).toBe('Dec 23, 23:00 UTC')
    // 01:30 UTC on the 24th is still the 23rd in New York, but the date is the UTC one.
    expect(clockTime(EVENING - 24 * HOUR, NOON, utc)).toBe('01:30 UTC')
    expect(clockTime(EVENING - 24 * HOUR, NOON, { ...utc, day: 'date-always' })).toBe('Dec 24, 01:30 UTC')
  })

  it('has the day of the week of UTC where it is asked for', () => {
    // Friday the 25th in UTC, Thursday the 24th in New York.
    expect(plain(clockTime(EVENING, EVENING + 24 * HOUR, { ...NEW_YORK, day: 'weekday' }))).toBe('Thu 8:30 PM EST')
    expect(clockTime(EVENING, EVENING, { ...utc, day: 'weekday' })).toBe('Fri 01:30 UTC')
    expect(clockTime(EVENING, EVENING, { ...utc, day: 'weekday-date' })).toBe('Fri, Dec 25, 01:30 UTC')
  })

  it('says UTC once from one time to another, and the date once', () => {
    expect(clockRange(NOON, NOON + 4 * MIN, NOON + 5 * MIN, utc)).toBe('17:00 to 17:04 UTC')
    expect(clockRange(EVENING - 4 * MIN, EVENING, EVENING, utc)).toBe('Dec 25, 01:26 to 01:30 UTC')
    expect(clockRange(EVENING, EVENING + 500, EVENING, utc)).toBe(clockTime(EVENING, EVENING, utc))
  })

  it('says nothing for a time that is not known', () => {
    expect(clockTime(NaN, EVENING, utc)).toBe('')
  })
})

describe('from one time to another', () => {
  it('says the zone once', () => {
    expect(plain(clockRange(EVENING - 4 * MIN, EVENING, EVENING, NEW_YORK))).toBe('8:26 PM to 8:30 PM EST')
  })

  it('is one time when both are written the same, or when the start is not known', () => {
    expect(clockRange(EVENING - 10_000, EVENING, EVENING, NEW_YORK)).toBe(clockTime(EVENING, EVENING, NEW_YORK))
    expect(clockRange(NaN, EVENING, EVENING, NEW_YORK)).toBe(clockTime(EVENING, EVENING, NEW_YORK))
    expect(clockRange(EVENING, NaN, EVENING, NEW_YORK)).toBe('')
  })

  it('says the day once when both are on the same one, and twice across midnight', () => {
    const later = EVENING + 30 * HOUR
    expect(plain(clockRange(EVENING - 4 * MIN, EVENING, later, NEW_YORK))).toBe('Dec 24, 8:26 PM to 8:30 PM EST')
    // Midnight in New York is 05:00 UTC.
    const midnight = Date.UTC(2026, 11, 25, 5)
    expect(plain(clockRange(midnight - 2 * MIN, midnight + 2 * MIN, later, NEW_YORK))).toBe('Dec 24, 11:58 PM to Dec 25, 12:02 AM EST')
  })

  it('says both days across midnight when one of them is today', () => {
    // Midnight in New York is 05:00 UTC. Read just after it, the end is today and the start was yesterday.
    const midnight = Date.UTC(2026, 11, 25, 5)
    const both = 'Dec 24, 11:58 PM to Dec 25, 12:02 AM EST'
    expect(plain(clockRange(midnight - 2 * MIN, midnight + 2 * MIN, midnight + 3 * MIN, NEW_YORK))).toBe(both)
    // Read just before it, the start is today and the end is tomorrow.
    expect(plain(clockRange(midnight - 2 * MIN, midnight + 2 * MIN, midnight - MIN, NEW_YORK))).toBe(both)
    // In UTC on a computer east of it, where both calendars say the 25th a few minutes after 00:00 UTC.
    const [from, to] = [Date.UTC(2026, 11, 24, 23, 58), Date.UTC(2026, 11, 25, 0, 2)]
    const guam = { utc: true, zone: 'Pacific/Guam', locale: US } as const
    expect(clockRange(from, to, to + MIN, guam)).toBe('Dec 24, 23:58 to Dec 25, 00:02 UTC')
    // Each end still has the day in the way that was asked for.
    expect(clockRange(from, to, to + MIN, { ...guam, day: 'weekday' })).toBe('Thu 23:58 to Fri 00:02 UTC')
  })

  it('says both zones when the clocks were changed in between', () => {
    // New York went from summer time to winter time at 06:00 UTC on 1 November 2026.
    const change = Date.UTC(2026, 10, 1, 6)
    expect(plain(clockRange(change - 2 * MIN, change + 2 * MIN, change + 2 * MIN, NEW_YORK))).toBe('1:58 AM EDT to 1:02 AM EST')
  })
})

describe('units', () => {
  it('convert by the exact definitions', () => {
    // NIST SP 811, appendix B.8: 1 mile = 1609.344 m, 1 nautical mile = 1852 m, 1 foot = 0.3048 m.
    expect(speedIn(1609.344 / 3600, 'mph')).toBeCloseTo(1, 12)
    expect(speedIn(1852 / 3600, 'kt')).toBeCloseTo(1, 12)
    expect(speedIn(0.44704, 'mph')).toBeCloseTo(1, 12) // The same table gives a mile per hour as 0.44704 m/s.
    expect(speedIn(12.5, 'm/s')).toBe(12.5)
    expect(speedIn(10, 'mph')).toBeCloseTo(22.369362920544, 9)
    expect(speedIn(10, 'kt')).toBeCloseTo(19.438444924406, 9)
    expect(MS_PER_KNOT).toBeCloseTo(0.514444444444, 12)
    expect(distanceIn(1.609344, 'mi')).toBeCloseTo(1, 12)
    expect(distanceIn(1.852, 'nmi')).toBeCloseTo(1, 12)
    expect(distanceIn(7.25, 'km')).toBe(7.25)
    expect(distanceIn(100, 'mi')).toBeCloseTo(62.137119223733, 9)
    expect(distanceIn(100, 'nmi')).toBeCloseTo(53.995680345572, 9)
  })

  it('convert a typed speed back to meters per second by the same definitions', () => {
    expect(speedFrom(1, 'mph')).toBeCloseTo(0.44704, 12)
    expect(speedFrom(1, 'kt')).toBe(MS_PER_KNOT)
    expect(speedFrom(12.5, 'm/s')).toBe(12.5)
    for (const unit of SPEED_UNITS) expect(speedIn(speedFrom(37, unit), unit)).toBeCloseTo(37, 12)
  })

  it('are three for speeds and three for distances, starting with miles', () => {
    expect(SPEED_UNITS).toEqual(['mph', 'kt', 'm/s'])
    expect(DISTANCE_UNITS).toEqual(['mi', 'km', 'nmi'])
    expect(USUAL_UNITS).toEqual({ speed: 'mph', distance: 'mi' })
    // Each has its name in full, for a pointer that rests on the short one.
    expect([...SPEED_UNITS, ...DISTANCE_UNITS].map((unit) => UNIT_WORDS[unit])).toEqual(['miles per hour', 'knots', 'meters per second', 'miles', 'kilometers', 'nautical miles'])
  })

  it('are read from what was saved, or not at all', () => {
    for (const s of SPEED_UNITS) for (const d of DISTANCE_UNITS) expect(readUnits({ speed: s, distance: d, more: 1 })).toEqual({ speed: s, distance: d })
    for (const bad of [null, undefined, 7, 'kt', [], {}, { speed: 'kt' }, { distance: 'km' }, { speed: 'km/h', distance: 'km' }, { speed: 'kt', distance: 'ft' }, { speed: 'toString', distance: 'mi' }, { speed: ['kt'], distance: 'mi' }]) {
      expect(readUnits(bad), JSON.stringify(bad)).toBeNull()
    }
  })
})

describe('a speed', () => {
  it('is whole in miles per hour and knots, and keeps a decimal in meters per second', () => {
    expect(speed(20, 'mph')).toBe('45 mph')
    expect(speed(20, 'kt')).toBe('39 kt')
    expect(speed(20, 'm/s')).toBe('20.0 m/s')
    expect(speed(20.5, 'm/s')).toBe('20.5 m/s')
    expect(speed(35 * MS_PER_KNOT, 'kt')).toBe('35 kt')
    expect(speed(35 * MS_PER_KNOT, 'mph')).toBe('40 mph')
    for (const knots of [1, 7, 19, 35, 64, 99, 130]) expect(speed(knots * MS_PER_KNOT, 'kt')).toBe(`${knots} kt`) // What the radar gives in knots comes back as given.
  })
  it('is never a minus zero', () => {
    for (const unit of SPEED_UNITS) expect(speed(-0.001, unit)).not.toContain('-')
    expect(speed(0, 'm/s')).toBe('0.0 m/s')
    expect(speed(-3, 'kt')).toBe('-6 kt')
  })
})

describe('a distance', () => {
  it('is in the unit that was chosen', () => {
    // 20 km.
    expect(distance(20, 'mi')).toBe('12.4 mi')
    expect(distance(20, 'km')).toBe('20.0 km')
    expect(distance(20, 'nmi')).toBe('10.8 nmi')
    expect(distance(20, 'mi', 0)).toBe('12 mi')
    expect(distance(0.04, 'km')).toBe('0.0 km')
  })
})

describe('a height', () => {
  it('is in feet, with a comma in the thousands', () => {
    expect(feet(38_400)).toBe('38,400 ft')
    expect(feet(500)).toBe('500 ft')
    expect(feet(38.4 * 1000)).toBe('38,400 ft') // Thousands of feet times a thousand is not always a whole number.
  })
  it('of a beam is to the nearest hundred feet', () => {
    expect(beamHeight(0.3048)).toBe('1,000 ft')
    expect(beamHeight(5.4)).toBe('17,700 ft') // 17,716.5 ft.
    expect(beamHeight(0.985)).toBe('3,200 ft')
    expect(beamHeight(0)).toBe('0 ft')
  })
})

describe('a movement', () => {
  it('is where it goes in plain words and miles per hour, when no unit is asked for', () => {
    expect(movement(225, 20)).toBe('northeast at 45 mph')
    expect(movement(170, 10)).toBe('north at 22 mph')
    expect(['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'].map((_, i) => toward(i * 45))).toEqual(['south', 'southwest', 'west', 'northwest', 'north', 'northeast', 'east', 'southeast'])
    expect(toward(359)).toBe('south')
    expect(toward(202.4)).toBe('north')
    expect(toward(202.6)).toBe('northeast')
  })
  it('is where it comes from in degrees, in the unit that is asked for', () => {
    const knots35 = 35 * MS_PER_KNOT
    expect(movement(250, knots35, 'kt')).toBe('from 250° at 35 kt')
    expect(movement(250, knots35, 'mph')).toBe('from 250° at 40 mph')
    expect(movement(250, knots35, 'm/s')).toBe('from 250° at 18.0 m/s')
    expect(movement(5, knots35, 'kt')).toBe('from 5° at 35 kt')
    // A whole number from 0 to 359.
    expect(movement(359.5, knots35, 'kt')).toBe('from 0° at 35 kt')
    expect(movement(360, knots35, 'kt')).toBe('from 0° at 35 kt')
    expect(movement(-10, knots35, 'kt')).toBe('from 350° at 35 kt')
    expect(movement(249.4, knots35, 'kt')).toBe('from 249° at 35 kt')
  })
})
