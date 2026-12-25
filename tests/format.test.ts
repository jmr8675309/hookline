import { afterEach, describe, expect, it, vi } from 'vitest'
import { clockRange, clockTime, type DayStyle } from '../src/core/format'

afterEach(() => void vi.restoreAllMocks())

const HOUR = 3_600_000
const MIN = 60_000
/** 8:30:15 in the evening of 24 December in New York, which is 01:30:15 on the 25th in UTC. */
const EVENING = Date.UTC(2026, 11, 25, 1, 30, 15)
const NEW_YORK = { zone: 'America/New_York' } as const
/** The short name of this computer's zone at a time, asked for on its own. */
const zoneOf = (ms: number) => new Intl.DateTimeFormat([], { timeZoneName: 'short' }).formatToParts(ms).find((p) => p.type === 'timeZoneName')!.value
const local = (ms: number, options: Intl.DateTimeFormatOptions) => new Date(ms).toLocaleString([], options)
const TIME = { hour: 'numeric', minute: '2-digit' } as const

describe('a time on screen', () => {
  it('names its zone', () => {
    // Whether the computer writes 8:30 PM or 20:30 is its own choice. The zone is always there.
    expect(clockTime(EVENING, EVENING, NEW_YORK)).toMatch(/^(8:30\sPM|20:30) EST$/)
    expect(clockTime(EVENING, EVENING, { zone: 'America/Chicago' })).toMatch(/^(7:30\sPM|19:30) CST$/)
    expect(clockTime(EVENING, EVENING, { zone: 'America/Denver' })).toMatch(/^(6:30\sPM|18:30) MST$/)
    // Summer time has another name.
    const july = Date.UTC(2026, 6, 4, 18, 5)
    expect(clockTime(july, july, NEW_YORK)).toMatch(/^(2:05\sPM|14:05) EDT$/)
  })

  it('names the zone of this computer when none is asked for', () => {
    const now = new Date(2026, 4, 20, 15, 30).getTime()
    expect(zoneOf(now)).not.toBe('')
    expect(clockTime(now - 2 * HOUR, now)).toBe(`${local(now - 2 * HOUR, TIME)} ${zoneOf(now - 2 * HOUR)}`)
  })

  it('has seconds for the time of a scan', () => {
    expect(clockTime(EVENING, EVENING, { ...NEW_YORK, seconds: true })).toMatch(/^(8:30:15\sPM|20:30:15) EST$/)
  })

  it('has no date today, and one on any other day', () => {
    const now = new Date(2026, 4, 20, 15, 30).getTime()
    const before = now - 30 * HOUR
    expect(clockTime(before, now)).toBe(`${local(before, { month: 'short', day: 'numeric' })}, ${local(before, TIME)} ${zoneOf(before)}`)
    expect(clockTime(before, now)).not.toBe(clockTime(before, before))
    // A minute before midnight is yesterday, however little time has passed.
    const midnight = new Date(2026, 4, 20).getTime()
    expect(clockTime(midnight - MIN, midnight + MIN)).toBe(`${local(midnight - MIN, { month: 'short', day: 'numeric' })}, ${local(midnight - MIN, TIME)} ${zoneOf(midnight - MIN)}`)
    // The day is that of the zone the time is written in: 01:30 UTC on the 25th is still the 24th in New York.
    expect(clockTime(EVENING - 24 * HOUR, EVENING, NEW_YORK)).toMatch(/23.* EST$/)
    expect(clockTime(EVENING - 24 * HOUR, EVENING, NEW_YORK)).not.toMatch(/24|25/)
  })

  it('gets the day it is asked for', () => {
    const yesterday = EVENING - 24 * HOUR
    const style = (day: DayStyle) => ({ ...NEW_YORK, day })
    expect(clockTime(EVENING, EVENING, style('date-always'))).toMatch(/^\D*24\D*, (8:30\sPM|20:30) EST$/)
    expect(clockTime(yesterday, EVENING, style('none'))).toMatch(/^(8:30\sPM|20:30) EST$/)
    // Wednesday the 23rd.
    const weekday = new Intl.DateTimeFormat([], { weekday: 'short', timeZone: 'America/New_York' }).format(yesterday)
    expect(clockTime(yesterday, EVENING, style('weekday'))).toMatch(new RegExp(`^${weekday} (8:30\\sPM|20:30) EST$`))
    expect(clockTime(yesterday, EVENING, style('weekday-date'))).toMatch(new RegExp(`^${weekday}\\D*23\\D*, (8:30\\sPM|20:30) EST$`))
    for (const day of ['weekday', 'weekday-date', 'date'] as const) expect(clockTime(EVENING, EVENING, style(day))).toMatch(/^(8:30\sPM|20:30) EST$/)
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
    const made = vi.spyOn(Intl, 'DateTimeFormat')
    const toLocale = vi.spyOn(Date.prototype, 'toLocaleString')
    for (let i = 0; i < 144; i++) clockTime(now - i * HOUR, now)
    expect(made).not.toHaveBeenCalled()
    expect(toLocale).not.toHaveBeenCalled()
  })
})

describe('from one time to another', () => {
  it('says the zone once', () => {
    expect(clockRange(EVENING - 4 * MIN, EVENING, EVENING, NEW_YORK)).toMatch(/^(8:26\sPM|20:26) to (8:30\sPM|20:30) EST$/)
  })

  it('is one time when both are written the same, or when the start is not known', () => {
    expect(clockRange(EVENING - 10_000, EVENING, EVENING, NEW_YORK)).toBe(clockTime(EVENING, EVENING, NEW_YORK))
    expect(clockRange(NaN, EVENING, EVENING, NEW_YORK)).toBe(clockTime(EVENING, EVENING, NEW_YORK))
    expect(clockRange(EVENING, NaN, EVENING, NEW_YORK)).toBe('')
  })

  it('says both zones when the clocks were changed in between', () => {
    // New York went from summer time to winter time at 06:00 UTC on 1 November 2026.
    const change = Date.UTC(2026, 10, 1, 6)
    expect(clockRange(change - 2 * MIN, change + 2 * MIN, change + 2 * MIN, NEW_YORK)).toMatch(/^(1:58\sAM|0?1:58) EDT to (1:02\sAM|0?1:02) EST$/)
  })
})
