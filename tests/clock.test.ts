import { describe, expect, it } from 'vitest'
import { SteadyTime } from '../src/core/steady-time'
import { FeedClock } from '../src/main/clock'

const MIN = 60_000
const HOUR = 60 * MIN
const REAL = Date.UTC(2026, 11, 24, 20, 30)
const header = (ms: number) => new Date(ms).toUTCString()

/** A PC whose clock can be wrong or changed, beside a counter that nobody can change. */
function pc(offMs = 0) {
  const t = { off: offMs, passed: 0, asleep: 0 }
  return {
    t,
    real: () => REAL + t.passed,
    clocks: { wall: () => REAL + t.passed + t.off, steady: () => 5000 + t.passed - t.asleep },
  }
}
/** Two replies, as the clock wants a second one before it believes a large change. */
const learnTwice = (clock: FeedClock, ms: number) => { clock.learn(header(ms)); clock.learn(header(ms)) }

describe('SteadyTime', () => {
  it('never falls behind when the PC clock is moved back or the counter pauses in sleep', () => {
    const p = pc()
    const time = new SteadyTime(REAL, p.clocks)
    p.t.passed = 10 * MIN
    expect(time.now()).toBe(REAL + 10 * MIN)
    p.t.off = -HOUR
    expect(time.now()).toBe(REAL + 10 * MIN)
    p.t.off = 0
    p.t.passed = 3 * HOUR
    p.t.asleep = 2 * HOUR
    expect(time.now()).toBe(REAL + 3 * HOUR)
  })
})

it('says what time has surely been reached, whatever is done to the PC clock', () => {
  const p = pc()
  const time = new SteadyTime(REAL, p.clocks)
  p.t.passed = 10 * MIN
  for (const off of [0, HOUR, -HOUR, 48 * HOUR]) {
    p.t.off = off
    expect(time.atLeast()).toBe(REAL + 10 * MIN)
  }
  p.t.asleep = 4 * MIN
  expect(time.atLeast()).toBe(REAL + 6 * MIN)
})

describe('FeedClock', () => {
  it('uses the PC clock until the feed has answered', () => {
    const p = pc(12_000)
    expect(new FeedClock(p.clocks).now()).toBe(REAL + 12_000)
  })

  it.each([-72 * HOUR, -24 * HOUR, -HOUR, -20 * MIN, -8 * MIN, -2 * MIN, 8 * MIN, HOUR, 72 * HOUR])('corrects a PC clock that is %i ms off', (off) => {
    const clock = new FeedClock(pc(off).clocks)
    learnTwice(clock, REAL)
    expect(Math.abs(clock.now() - REAL)).toBeLessThan(2000)
  })

  it('never makes a scan look newer when the PC clock changes while the feed is down', () => {
    for (const [before, after] of [[HOUR, 0], [0, -HOUR], [0, HOUR], [-24 * HOUR, 0]] as const) {
      const p = pc(before)
      const clock = new FeedClock(p.clocks)
      learnTwice(clock, REAL)
      p.t.passed = 70 * MIN
      p.t.off = after
      expect(clock.now()).toBeGreaterThanOrEqual(p.real() - 2000)
      learnTwice(clock, p.real())
      expect(Math.abs(clock.now() - p.real())).toBeLessThan(2000)
    }
  })

  it('ignores missing, nonsense and absurd dates', () => {
    const clock = new FeedClock(pc().clocks)
    learnTwice(clock, REAL)
    for (const bad of [null, '', '0', '-1', 'foo 5', 'yesterday-ish', header(0), 'Sat, 13 Sep 275760 00:00:00 GMT', '2026-12-24T20:00:00Z']) {
      clock.learn(bad)
      clock.learn(bad)
      expect(Math.abs(clock.now() - REAL)).toBeLessThan(2000)
    }
  })

  it('does not believe a large change after one reply', () => {
    const clock = new FeedClock(pc().clocks)
    learnTwice(clock, REAL)
    clock.learn(header(REAL - 24 * HOUR))
    expect(Math.abs(clock.now() - REAL)).toBeLessThan(2000)
    clock.learn(header(REAL))
    clock.learn(header(REAL - 24 * HOUR)) // Not two in a row.
    expect(Math.abs(clock.now() - REAL)).toBeLessThan(2000)
  })

  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10)

  it('asks again with the right time when the first reply shows the clock was wrong', async () => {
    const clock = new FeedClock(pc(-24 * HOUR).clocks)
    const asked: string[] = []
    const answer = await clock.steady(async (now) => { asked.push(day(now)); clock.learn(header(REAL)); return day(now) })
    expect(asked).toEqual(['2026-12-23', '2026-12-24'])
    expect(answer).toBe('2026-12-24')
    expect(Math.abs(clock.now() - REAL)).toBeLessThan(2000)
  })

  it('ends on the right day when a single reply carries a wrong date', async () => {
    const clock = new FeedClock(pc().clocks)
    const dates = [REAL - 48 * HOUR, REAL, REAL]
    const asked: string[] = []
    const answer = await clock.steady(async (now) => { asked.push(day(now)); clock.learn(header(dates.shift()!)); return day(now) })
    expect(asked).toEqual(['2026-12-24', '2026-12-22', '2026-12-24'])
    expect(answer).toBe('2026-12-24')
  })

  it('gives up rather than go on with a clock it knows to be wrong', async () => {
    const clock = new FeedClock(pc(-HOUR).clocks)
    const dates = [REAL, REAL - 48 * HOUR, REAL]
    await expect(clock.steady(async () => clock.learn(header(dates.shift()!)))).rejects.toThrow(/time/)
    await clock.steady(async () => clock.learn(header(REAL))) // The next check gets it right.
    expect(Math.abs(clock.now() - REAL)).toBeLessThan(2000)
  })

  it('asks once when the clock is right, however long the answer takes', async () => {
    const p = pc()
    const clock = new FeedClock(p.clocks)
    let asked = 0
    await clock.steady(async () => { asked++; p.t.passed += 5 * MIN; clock.learn(header(p.real())) })
    expect(asked).toBe(1)
  })
})
