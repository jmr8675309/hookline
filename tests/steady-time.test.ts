import { describe, expect, it } from 'vitest'
import { SleepClocks, SteadyTime } from '../src/core/steady-time'

const MIN = 60_000
const HOUR = 60 * MIN
const REAL = Date.UTC(2026, 11, 25, 1, 21)

/**
 * A PC whose steady clock stops in sleep, as on Linux. `up` is the time since it was
 * switched on, which goes on in sleep unless `upStops` says otherwise.
 */
function pc({ upStops = false, steadyStops = true } = {}) {
  const t = { passed: 0, asleep: 0, off: 0 }
  const clocks = new SleepClocks(() => 90_000 + t.passed - (upStops ? t.asleep : 0), {
    wall: () => REAL + t.passed + t.off,
    steady: () => 5000 + t.passed - (steadyStops ? t.asleep : 0),
  })
  /** Awake for some time. */
  const run = (ms: number) => { t.passed += ms }
  const sleep = (ms: number) => {
    clocks.suspend()
    t.passed += ms
    t.asleep += ms
    clocks.resume()
  }
  return { t, clocks, run, sleep }
}

describe('a steady clock that counts sleep', () => {
  it('moves on by the time slept, to within the second that is left off', () => {
    const p = pc()
    const before = p.clocks.steady()
    p.run(10 * MIN)
    p.sleep(3 * HOUR)
    p.run(5 * MIN)
    const passed = p.clocks.steady() - before
    expect(passed).toBeLessThanOrEqual(3 * HOUR + 15 * MIN)
    expect(passed).toBeGreaterThanOrEqual(3 * HOUR + 15 * MIN - 1000)
  })

  it('adds nothing where the steady clock counted the sleep itself, as on Windows', () => {
    const p = pc({ steadyStops: false })
    const before = p.clocks.steady()
    p.sleep(3 * HOUR)
    expect(p.clocks.steady() - before).toBe(3 * HOUR)
  })

  it('does not take the word of the PC clock alone for how long the sleep was', () => {
    const p = pc()
    const before = p.clocks.steady()
    p.clocks.suspend()
    p.t.passed += 10 * MIN
    p.t.asleep += 10 * MIN
    p.t.off = 5 * HOUR // Set right, or wrong, while it slept.
    p.clocks.resume()
    expect(p.clocks.steady() - before).toBeLessThanOrEqual(10 * MIN)
    expect(p.clocks.steady() - before).toBeGreaterThanOrEqual(10 * MIN - 1000)
  })

  it('never goes back when the PC clock was moved back during sleep', () => {
    const p = pc()
    const before = p.clocks.steady()
    p.clocks.suspend()
    p.t.passed += HOUR
    p.t.asleep += HOUR
    p.t.off = -5 * HOUR
    p.clocks.resume()
    expect(p.clocks.steady() - before).toBe(0)
  })

  it('adds nothing where the time since switching on stops in sleep too, so that nothing ends early on a guess', () => {
    const p = pc({ upStops: true })
    const before = p.clocks.steady()
    p.sleep(3 * HOUR)
    expect(p.clocks.steady() - before).toBe(0)
  })

  it('adds nothing for a clock change without sleep, or for waking up that was never preceded by sleep', () => {
    const p = pc()
    const before = p.clocks.steady()
    p.t.off = 5 * HOUR
    p.clocks.resume()
    p.run(MIN)
    expect(p.clocks.steady() - before).toBe(MIN)
    p.sleep(0) // Asleep and awake in the same moment.
    expect(p.clocks.steady() - before).toBe(MIN)
  })

  it('counts from the first of two notices of sleep, and counts each sleep once', () => {
    const p = pc()
    const before = p.clocks.steady()
    p.clocks.suspend()
    p.t.passed += HOUR
    p.t.asleep += HOUR
    p.clocks.suspend()
    p.clocks.resume()
    p.clocks.resume()
    expect(p.clocks.steady() - before).toBeGreaterThanOrEqual(HOUR - 1000)
    expect(p.clocks.steady() - before).toBeLessThanOrEqual(HOUR)
  })

  it('lets a known time say that the hours slept have surely passed', () => {
    const p = pc()
    const time = new SteadyTime(REAL, p.clocks)
    p.sleep(3 * HOUR)
    expect(time.atLeast()).toBeGreaterThanOrEqual(REAL + 3 * HOUR - 1000)
    expect(time.atLeast()).toBeLessThanOrEqual(time.now())
    expect(time.now()).toBe(REAL + 3 * HOUR)
  })
})
