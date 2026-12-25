import { PC_CLOCKS, SteadyTime, type Clocks } from '../core/steady-time'

/** A change this large could move us to another day's folder, so one reply is not enough. */
const LARGE_MS = 60_000
const MAX_TRIES = 3
/** The form that HTTP requires: Thu, 24 Dec 2026 20:30:00 GMT. */
const HTTP_DATE = /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} 20[2-9]\d \d{2}:\d{2}:\d{2} GMT$/

/** The time in a Date header, or null when it has none that we can use. */
export function headerTimeMs(dateHeader: string | null): number | null {
  if (dateHeader === null || !HTTP_DATE.test(dateHeader)) return null
  const ms = Date.parse(dateHeader)
  return Number.isFinite(ms) ? ms : null
}

/**
 * The time according to the radar feed. A wrong PC clock would otherwise make an
 * old scan look current and send us to the wrong day's folder.
 */
export class FeedClock {
  private known: SteadyTime | null = null
  /** A very different time, seen in one reply. Believed once a second reply agrees. */
  private doubt: SteadyTime | null = null

  constructor(private readonly clocks: Clocks = PC_CLOCKS) {}

  now(): number {
    return this.known?.now() ?? this.clocks.wall()
  }

  /** Takes the Date header of a reply that has just arrived. */
  learn(dateHeader: string | null): void {
    const feedMs = headerTimeMs(dateHeader)
    if (feedMs === null) return
    const agrees = (ms: number | undefined) => ms !== undefined && Math.abs(feedMs - ms) <= LARGE_MS
    const time = new SteadyTime(feedMs, this.clocks)
    if (agrees(this.now()) || agrees(this.doubt?.now())) {
      this.known = time
      this.doubt = null
    } else {
      this.doubt = time
    }
  }

  /** Runs a request that depends on the time, again if its replies show that the time was wrong. */
  async steady<T>(run: (now: number) => Promise<T>): Promise<T> {
    const best = () => this.doubt?.now() ?? this.now()
    for (let tries = 1; ; tries++) {
      const asked = best()
      const began = this.clocks.steady()
      const answer = await run(asked)
      const expected = asked + this.clocks.steady() - began
      if (Math.abs(best() - expected) <= LARGE_MS) return answer
      if (tries === MAX_TRIES) {
        if (this.known) return answer
        throw new Error('The radar feed gives no consistent time')
      }
    }
  }
}
