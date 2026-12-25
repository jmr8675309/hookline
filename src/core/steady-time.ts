export interface Clocks {
  /** The PC's clock, which can be wrong or changed at any moment. */
  wall(): number
  /** Milliseconds since some start. Never changed, but may pause while the PC sleeps. */
  steady(): number
}

export const PC_CLOCKS: Clocks = { wall: () => Date.now(), steady: () => performance.now() }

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
