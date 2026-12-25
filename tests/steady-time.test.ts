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

describe('between the notice of sleep and the notice of waking up', () => {
  /** Asleep without a word of waking up, as when the PC wakes by itself for a moment. */
  const doze = (p: ReturnType<typeof pc>, ms: number) => {
    p.t.passed += ms
    p.t.asleep += ms
  }

  it('a time that is first known then is not given the sleep before it once more', () => {
    const p = pc()
    p.clocks.suspend()
    doze(p, 3 * HOUR)
    const made = new SteadyTime(REAL + 3 * HOUR, p.clocks)
    p.clocks.resume()
    expect(made.atLeast()).toBe(REAL + 3 * HOUR)
    p.run(5 * MIN)
    expect(made.atLeast()).toBe(REAL + 3 * HOUR + 5 * MIN)
  })

  it('such a time gets the sleep that came after it, and no more', () => {
    const p = pc()
    p.clocks.suspend()
    doze(p, 2 * HOUR)
    const made = new SteadyTime(REAL + 2 * HOUR, p.clocks)
    p.run(20_000)
    doze(p, HOUR)
    p.clocks.resume()
    const truly = REAL + 3 * HOUR + 20_000
    expect(made.atLeast()).toBeLessThanOrEqual(truly)
    expect(made.atLeast()).toBeGreaterThanOrEqual(truly - 1000)
    expect(made.now()).toBe(truly)
  })

  it('the sleep so far is counted at once, without waiting for the notice of waking up', () => {
    const p = pc()
    const old = new SteadyTime(REAL, p.clocks)
    p.clocks.suspend()
    doze(p, 2 * HOUR)
    expect(old.atLeast()).toBeGreaterThanOrEqual(REAL + 2 * HOUR - 1000)
    expect(old.atLeast()).toBeLessThanOrEqual(REAL + 2 * HOUR)
    p.run(20_000)
    doze(p, HOUR)
    p.clocks.resume()
    expect(old.atLeast()).toBeGreaterThanOrEqual(REAL + 3 * HOUR + 20_000 - 2000) // A second left off for each sleep.
    expect(old.atLeast()).toBeLessThanOrEqual(REAL + 3 * HOUR + 20_000)
  })

  it('never runs back, and a PC clock that is set back and right again adds no time', () => {
    const p = pc()
    p.clocks.suspend()
    doze(p, 2 * HOUR)
    p.t.off = -HOUR // Wrong for a moment.
    const made = new SteadyTime(REAL + 2 * HOUR, p.clocks)
    const before = p.clocks.steady()
    p.t.off = 0
    expect(p.clocks.steady()).toBeGreaterThanOrEqual(before)
    p.run(MIN)
    p.clocks.resume()
    expect(made.atLeast()).toBe(REAL + 2 * HOUR + MIN) // No sleep since it was made.
    p.t.off = -5 * HOUR
    expect(p.clocks.steady()).toBe(before + MIN)
  })

  it('a time since switching on that is counted in whole seconds adds nothing while awake', () => {
    const t = { passed: 0 }
    const clocks = new SleepClocks(() => Math.floor((90_900 + t.passed) / 1000) * 1000, { wall: () => REAL + t.passed, steady: () => 5000 + t.passed })
    const made = new SteadyTime(REAL, clocks)
    clocks.suspend()
    for (let i = 0; i < 50; i++) {
      t.passed += 730
      expect(made.atLeast()).toBe(REAL + t.passed)
    }
    clocks.resume()
    expect(made.atLeast()).toBe(REAL + t.passed)
  })
})
