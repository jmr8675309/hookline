import { ALERT_EVENTS, CHECK_MS, CHECK_TIMEOUT_MS, parseAlerts, type Alert } from '../core/alerts'
import { PC_CLOCKS, SteadyTime, type Clocks } from '../core/steady-time'
import type { AlertStatus } from '../shared/api'
import { headerTimeMs } from './clock'

const ADDRESS = `https://api.weather.gov/alerts/active?status=actual&event=${ALERT_EVENTS.map(encodeURIComponent).join(',')}`

/** After the PC wakes up the network often takes some seconds. Failed checks are tried again this soon, this many times. */
const HURRY_MS = 3000
const HURRY_TRIES = 4

export interface AlertDeps {
  fetch: typeof globalThis.fetch
  clocks?: Clocks
  emit(status: AlertStatus): void
  after(ms: number, run: () => void): () => void
}

/** Keeps the active warnings of the whole country up to date. */
export class AlertService {
  private alerts: Alert[] = []
  /**
   * Runs from the last good reply, and starts at that reply's own Date. The PC's clock
   * could hide warnings that still count. Give it clocks that count sleep (`SleepClocks`),
   * or warnings that ended while the PC slept stay until the next good reply.
   */
  private since: SteadyTime | null = null
  /** Checks that have failed since the last good reply. */
  private missed = 0
  /** Failed checks that are still to be tried again in a hurry. */
  private hurry = 0
  private readonly clocks: Clocks
  /** Of the check that is running or planned. Null when stopped. */
  private abort: AbortController | null = null
  private cancelWait = () => {}

  constructor(private readonly deps: AlertDeps) {
    this.clocks = deps.clocks ?? PC_CLOCKS
  }

  /** Also for a page that has reloaded: it gets what is known, then a fresh check. */
  start(): void {
    this.tell()
    this.restart()
  }

  /**
   * For when the PC has woken up. The page hears at once what time it has become, so that a
   * warning that ended meanwhile goes without waiting for an answer that may never come.
   * Then it checks now: a check from before the PC slept may never be answered, so it is dropped.
   */
  refresh(): void {
    if (!this.abort) return
    this.hurry = HURRY_TRIES
    this.tell()
    this.restart()
  }

  private restart(): void {
    this.stop()
    this.abort = new AbortController()
    void this.check(this.abort.signal)
  }

  stop(): void {
    this.abort?.abort()
    this.abort = null
    this.cancelWait()
  }

  private tell(): void {
    const [nowMs, atLeastMs] = this.since ? [this.since.now(), this.since.atLeast()] : [this.clocks.wall(), this.clocks.wall()]
    this.deps.emit({ alerts: this.alerts, agoMs: this.since?.elapsed() ?? null, missed: this.missed, nowMs, atLeastMs })
  }

  private async check(signal: AbortSignal): Promise<void> {
    try {
      const res = await this.deps.fetch(ADDRESS, {
        headers: { 'user-agent': 'hookline', accept: 'application/geo+json' },
        signal: AbortSignal.any([signal, AbortSignal.timeout(CHECK_TIMEOUT_MS)]),
        redirect: 'error',
      })
      if (!res.ok) throw new Error(`Warnings: HTTP ${res.status}`)
      const date = res.headers.get('date')
      const alerts = parseAlerts(await res.json())
      if (signal.aborted) return
      this.alerts = alerts
      this.since = new SteadyTime(headerTimeMs(date) ?? this.clocks.wall(), this.clocks)
      this.missed = 0
      this.hurry = 0
    } catch (error) {
      if (signal.aborted) return
      this.missed++
      console.warn('Checking warnings failed:', error)
    }
    if (signal.aborted) return
    this.tell() // Also after a failure: the page shows how old its warnings are.
    this.cancelWait = this.deps.after(this.hurry > 0 ? HURRY_MS : CHECK_MS, () => void this.check(signal))
    this.hurry = Math.max(0, this.hurry - 1)
  }
}
