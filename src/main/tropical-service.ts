import { PC_CLOCKS, SteadyTime, type Clocks } from '../core/steady-time'
import { LIST_MS, type Forecast, type ForecastFile, type ListedStorm, type TropicalStorm } from '../core/tropical'
import type { TropicalStatus } from '../shared/api'

/** After a failure it is tried again sooner. */
const RETRY_MS = 60_000

export interface TropicalDeps {
  list(signal: AbortSignal): Promise<{ storms: ListedStorm[]; unread: number }>
  forecast(file: ForecastFile, signal: AbortSignal): Promise<Forecast>
  nowMs(): number
  clocks?: Clocks
  emit(status: TropicalStatus): void
  after(ms: number, run: () => void): () => void
}

/** Keeps the active hurricanes and tropical storms, and the newest forecast of each, up to date. */
export class TropicalService {
  private storms: TropicalStorm[] = []
  private unread = 0
  /** Runs from the last good list. */
  private since: SteadyTime | null = null
  private failed = false
  /** The newest forecast of each storm that could be loaded, by the storm's id. */
  private held = new Map<string, { key: string; forecast: Forecast }>()
  /** Of the check that is running or planned. Null when stopped. */
  private abort: AbortController | null = null
  private cancelWait = () => {}

  constructor(private readonly deps: TropicalDeps) {}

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

  private tell(): void {
    this.deps.emit({ storms: this.storms, unread: this.unread, agoMs: this.since?.elapsed() ?? null, failed: this.failed, nowMs: this.deps.nowMs() })
  }

  private async check(signal: AbortSignal): Promise<void> {
    let again = false
    try {
      const { storms, unread } = await this.deps.list(signal)
      const since = new SteadyTime(this.deps.nowMs(), this.deps.clocks ?? PC_CLOCKS)
      const next = await Promise.all(storms.map((s) => this.complete(s, signal)))
      if (signal.aborted) return
      this.storms = next
      this.unread = unread
      this.since = since
      this.failed = false
      again = next.some((s) => s.forecastLate)
      for (const id of [...this.held.keys()]) if (!next.some((s) => s.id === id)) this.held.delete(id)
    } catch (error) {
      if (signal.aborted) return
      this.failed = again = true
      console.warn('Checking hurricanes failed:', error)
    }
    this.tell()
    this.cancelWait = this.deps.after(again ? RETRY_MS : LIST_MS, () => void this.check(signal))
  }

  /** With its forecast. When the newest cannot be loaded the one before stays, and says so. */
  private async complete({ file, ...storm }: ListedStorm, signal: AbortSignal): Promise<TropicalStorm> {
    const before = this.held.get(storm.id)
    if (!file || file === 'unreadable') return { ...storm, forecast: before?.forecast ?? null, forecastLate: file !== null }
    const key = `${file.url}|${file.version}`
    if (before?.key === key) return { ...storm, forecast: before.forecast, forecastLate: false }
    try {
      const forecast = await this.deps.forecast(file, signal)
      if (!signal.aborted) this.held.set(storm.id, { key, forecast })
      return { ...storm, forecast, forecastLate: false }
    } catch (error) {
      if (!signal.aborted) console.warn(`The forecast of ${storm.name}:`, error)
      return { ...storm, forecast: before?.forecast ?? null, forecastLate: true }
    }
  }
}
