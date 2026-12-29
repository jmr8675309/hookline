import { BUOYS_MS, joinReports, type Buoy, type Report, type Station } from '../core/buoys'
import { PC_CLOCKS, SteadyTime, type Clocks } from '../core/steady-time'
import type { BuoyStatus } from '../shared/api'

/** After a failure it is tried again sooner. */
const RETRY_MS = 60_000
/** Names and places of stations hardly ever change. */
const STATIONS_MS = 24 * 3_600_000
const HOUR_MS = 3_600_000
/** This hour and the two before: enough for the last waves of every buoy. */
const HOURS_BACK = [0, 1, 2]

export interface BuoyDeps {
  newest(signal: AbortSignal): Promise<Report[]>
  hour(hour: number, signal: AbortSignal): Promise<Report[]>
  stations(signal: AbortSignal): Promise<Map<string, Station>>
  nowMs(): number
  clocks?: Clocks
  emit(status: BuoyStatus): void
  after(ms: number, run: () => void): () => void
}

/** Keeps the newest readings of all buoys up to date while they are shown. */
export class BuoyService {
  private buoys: Buoy[] = []
  /** Runs from the last good answer. */
  private since: SteadyTime | null = null
  private failed = false
  private stations: { list: Map<string, Station>; since: SteadyTime } | null = null
  /** Of the check that is running or planned. Null when stopped. */
  private abort: AbortController | null = null
  private cancelWait = () => {}

  constructor(private readonly deps: BuoyDeps) {}

  /** Also for a page that has reloaded: it gets what is known, then a fresh check. */
  start(): void {
    this.tell()
    this.restart()
  }

  /** Checks now, for example when the PC wakes up. */
  refresh(): void {
    if (!this.abort) return
    this.tell()
    this.restart()
  }

  stop(): void {
    this.abort?.abort()
    this.abort = null
    this.cancelWait()
  }

  private restart(): void {
    this.stop()
    this.abort = new AbortController()
    void this.check(this.abort.signal)
  }

  private time(ms: number): SteadyTime {
    return new SteadyTime(ms, this.deps.clocks ?? PC_CLOCKS)
  }

  private tell(): void {
    this.deps.emit({ buoys: this.buoys, agoMs: this.since?.elapsed() ?? null, failed: this.failed, nowMs: this.deps.nowMs() })
  }

  private async check(signal: AbortSignal): Promise<void> {
    /** Something besides the newest reports is missing, so it is asked for again soon. */
    let short = false
    const orNone = <T>(asked: Promise<T>, what: string): Promise<T | null> => asked.catch((error) => {
      if (!signal.aborted) console.warn(`${what}:`, error)
      short = true
      return null
    })
    try {
      const now = this.deps.nowMs()
      const hours = HOURS_BACK.map((back) => new Date(now - back * HOUR_MS).getUTCHours())
      const known = this.stations && this.stations.since.elapsed() < STATIONS_MS
      const [newest, stations, ...earlier] = await Promise.all([
        this.deps.newest(signal),
        known ? null : orNone(this.deps.stations(signal), 'The list of buoys could not be loaded'),
        ...hours.map((hour) => orNone(this.deps.hour(hour, signal), `The buoy reports of hour ${hour} could not be loaded`)),
      ])
      if (signal.aborted) return
      if (stations) this.stations = { list: stations, since: this.time(0) }
      this.buoys = joinReports(newest, earlier.flatMap((reports) => reports ?? []), this.stations?.list ?? new Map(), this.deps.nowMs())
      this.since = this.time(0)
      this.failed = false
    } catch (error) {
      if (signal.aborted) return
      this.failed = true
      console.warn('Checking buoys failed:', error)
    }
    this.tell()
    this.cancelWait = this.deps.after(this.failed || short ? RETRY_MS : BUOYS_MS, () => void this.check(signal))
  }
}
