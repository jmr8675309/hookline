export interface Clocks {
  /** The PC's clock, which can be wrong or changed at any moment. */
  wall(): number
  /** Milliseconds since some start. Never changed, but may pause while the PC sleeps. */
  steady(): number
}

export const PC_CLOCKS: Clocks = { wall: () => Date.now(), steady: () => performance.now() }

/** Some systems count the time since they were switched on in whole seconds. One is left off, so that sleep is never overcounted. */
const UP_STEP_MS = 1000

/**
 * The PC's clocks, with a steady clock that does not stand still while the PC sleeps. Tell
 * it when the PC goes to sleep and when it wakes up.
 *
 * It adds the time that the steady clock did not see, but only as much as two other clocks
 * both say has passed: the PC's clock and the time since the PC was switched on. The PC's
 * clock alone can be set to anywhere, also during sleep, and a warning must not end early
 * because of that. Where the time since switching on does not count sleep either, nothing
 * is added, and all stays as it was without this.
 */
export class SleepClocks implements Clocks {
  private sleptMs = 0
  private asleep: { wall: number; steady: number; up: number } | null = null

  /** `upMs`: milliseconds since the PC was switched on, sleep included, such as `os.uptime()` gives in seconds. */
  constructor(private readonly upMs: () => number, private readonly pc: Clocks = PC_CLOCKS) {}

  wall(): number {
    return this.pc.wall()
  }

  steady(): number {
    return this.pc.steady() + this.sleptMs
  }

  /** The PC is about to sleep. Told twice, the first time counts. */
  suspend(): void {
    this.asleep ??= { wall: this.pc.wall(), steady: this.pc.steady(), up: this.upMs() }
  }

  /** The PC is awake again. */
  resume(): void {
    const then = this.asleep
    this.asleep = null
    if (!then) return
    const seen = this.pc.steady() - then.steady
    const passed = Math.min(this.pc.wall() - then.wall, this.upMs() - then.up - UP_STEP_MS)
    if (passed > seen) this.sleptMs += passed - seen
  }
}

/**
 * A known time that keeps running. It moves on by whichever clock says more time
 * has passed, so after a clock change a scan can look too old, never too new.
 */
export class SteadyTime {
  private readonly wallThen: number
  private readonly steadyThen: number

  constructor(private readonly then: number, private readonly clocks: Clocks = PC_CLOCKS) {
    this.wallThen = clocks.wall()
    this.steadyThen = clocks.steady()
  }

  now(): number {
    return this.then + this.elapsed()
  }

  /** Time passed, by whichever clock says more. */
  elapsed(): number {
    return Math.max(this.clocks.wall() - this.wallThen, this.clocks.steady() - this.steadyThen)
  }

  /**
   * The time that has surely been reached. The steady clock may pause but never runs
   * ahead, while the PC's clock can be moved to anywhere. For taking things away:
   * a warning that still counts must not vanish because someone set the clock.
   */
  atLeast(): number {
    return this.then + this.clocks.steady() - this.steadyThen
  }
}
