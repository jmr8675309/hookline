import { mergeTilts, type LiveTilts } from '../core/live-scan'
import type { Moment } from '../core/types'
import type { RadarStatus, ScanInfo } from '../shared/api'
import { DecoderStoppedError } from './decode-pool'
import type { DecodedScan } from './decode-worker'
import { BadScanError, scanTimeMs } from './feeds/level2'
import type { HeldScan } from './product-service'

const CHECK_MS = 30_000
const MAX_WAIT_MS = 300_000
/** How many scans to download in one check, newest first, while an older one is on screen. */
const MAX_TRIES = 3
/** How soon to try again when the PC woke up during a check that failed. */
const HURRY_MS = 1000
/** With nothing on screen, look further: a failing radar sends many broken scans in a row. */
const MAX_FIRST_TRIES = 12
/** A scan that stops the decoder this often is treated as unusable. */
const MAX_STOPS = 3
/** The file and the pieces of one scan give its start to within this. The next scan begins minutes later. */
const SAME_SCAN_MS = 2000
/** The slowest turn of the dish takes over a minute. After this long without a new circle the scan has stopped. */
const QUIET_MS = 180_000

export interface RadarDeps {
  /** The newest scan, or the newest one older than `before`. */
  latestKey(site: string, signal: AbortSignal, before?: string): Promise<string | null>
  /** The last scan of a radar that has been down for days. */
  olderKey(site: string, signal: AbortSignal, before?: string): Promise<string | null>
  fetchScan(key: string, signal: AbortSignal): Promise<Uint8Array>
  decode(file: Uint8Array, signal: AbortSignal): Promise<DecodedScan>
  /** The feed's time. */
  nowMs(): number
  emit(status: RadarStatus): void
  /** Runs something later. Returns a way to cancel it. */
  after(ms: number, run: () => void): () => void
}

/** A scan that is still being made, or whose file has not come yet. */
interface Live {
  scan: LiveTilts
  /** What was on screen before it, which fills its gaps. */
  before: HeldScan | null
  /** When its newest circle came. */
  heardMs: number
}

interface Session {
  site: string
  abort: AbortController
  /** The newest good scan file. Its id is its key. */
  file: HeldScan | null
  /** Null unless it is newer than `file`. */
  live: Live | null
  /** The page has this one. */
  screen: HeldScan | null
  unusable: Set<string>
  /** How often each scan has stopped the decoder. */
  stops: Map<string, number>
  /** The newest key already dealt with, whether or not it could be used. */
  settledKey: string | null
  /** Whether we already searched for the last scan of a radar that is down. */
  lookedBack: boolean
  failures: number
  status: RadarStatus
  checking: boolean
  /** Someone asked for a check while one was running. */
  hurry: boolean
  /** Pieces of a scan have already started a check since the scan files last answered. */
  nudged: boolean
  cancelWait: () => void
}

/** Keeps the newest scan of one site loaded. */
export class RadarService {
  private session: Session | null = null
  private circles = 0

  constructor(private readonly deps: RadarDeps) {}

  select(site: string): void {
    if (this.session?.site === site) {
      this.deps.emit({ ...this.session.status, nowMs: this.deps.nowMs() }) // The page may have reloaded.
      this.refresh()
      return
    }
    this.stop()
    const session: Session = {
      site, abort: new AbortController(), file: null, live: null, screen: null, unusable: new Set(), stops: new Map(), settledKey: null, lookedBack: false,
      failures: 0, checking: false, hurry: false, nudged: false, cancelWait: () => {},
      status: { site, scan: null, loading: true, problem: null, nowMs: this.deps.nowMs() },
    }
    this.session = session
    this.deps.emit(session.status)
    void this.check(session)
  }

  /** Looks for a new scan now instead of waiting for the next check. */
  refresh(): void {
    const s = this.session
    if (!s) return
    s.failures = 0
    if (s.checking) {
      s.hurry = true
      return
    }
    s.cancelWait()
    void this.check(s)
  }

  stop(): void {
    this.session?.abort.abort()
    this.session?.cancelWait()
    this.session = null
  }

  /** The newest scan that has a file. */
  newestKey(): string | null {
    return this.session?.file?.id ?? null
  }

  /** The scan on screen, which can be newer than the newest file. */
  onScreen(): HeldScan | null {
    return this.session?.screen ?? null
  }

  /** Takes what has come so far of a scan that is still being made. A newer file always wins. */
  receive(site: string, scan: LiveTilts): void {
    const s = this.session
    if (s?.site !== site || scan.tilts.length === 0 || (s.file && !isLater(scan, s.file))) return
    const before = s.live?.scan.startMs === scan.startMs ? s.live.before : s.screen
    s.live = { scan, before, heardMs: this.deps.nowMs() }
    this.showLive(s)
    // What is on screen is new, so nothing is said about trouble with the scan files.
    this.tell(s, { problem: null })
    // The connection works again. The files are not left waiting for as long as it was down.
    // Only once until they answer: files that go on failing are still asked less and less often.
    if (s.failures > 1 && !s.nudged) {
      s.nudged = true
      this.refresh()
    }
  }

  /** Pieces of a scan have come a moment ago, so what is on screen is new whatever the scan files do. */
  private hears(s: Session): boolean {
    return s.live !== null && this.deps.nowMs() - s.live.heardMs < QUIET_MS
  }

  private showLive(s: Session): void {
    const { scan, before } = s.live!
    const tilts = mergeTilts(scan.tilts, before?.tilts ?? [], scan.finished)
    s.screen = {
      id: `live/${s.site}/${++this.circles}`, site: s.site, startMs: scan.startMs, tilts,
      velocities: [...new Set([...scan.velocities, ...tilts.flatMap((t) => t.byMoment.VEL ?? [])])], ...heightOf(scan.antennaM ?? before?.antennaM),
    }
  }

  private showFile(s: Session, file: HeldScan): void {
    s.file = file
    if (s.live && isLater(s.live.scan, file)) {
      // It holds the whole scan before, which the pieces may not have done.
      if (!s.live.before || !isLater(s.live.before, file)) {
        s.live.before = file
        this.showLive(s)
      }
    } else {
      s.live = null
      s.screen = file
    }
  }

  private tell(s: Session, change: Partial<RadarStatus>): void {
    const nowMs = this.deps.nowMs()
    const isLive = s.live !== null && !s.live.scan.finished && nowMs - s.live.heardMs < QUIET_MS
    s.status = { ...s.status, scan: s.screen && infoOf(s.screen, isLive), nowMs, ...change }
    this.deps.emit(s.status)
  }

  private async check(s: Session): Promise<void> {
    const { signal } = s.abort
    s.checking = true
    // Sent even when nothing changed: the page needs the time.
    const update = (problem: string | null) => this.tell(s, { loading: false, problem })
    try {
      const newest = await this.deps.latestKey(s.site, signal)
      if (signal.aborted) return
      if (newest === null) {
        if (!s.file && !s.lookedBack) await this.loadLast(s)
        if (signal.aborted) return
        update(s.live ? null : `No scans from ${s.site} today or yesterday. The radar may be offline.`)
      } else {
        const done = newest === s.settledKey || (await this.loadNewest(s, newest, this.deps.latestKey))
        if (signal.aborted) return
        if (done) s.settledKey = newest
        const isShown = s.file?.id === newest || (s.live !== null && s.live.scan.startMs + SAME_SCAN_MS >= scanTimeMs(newest))
        const what = (s.stops.get(newest) ?? 0) >= MAX_STOPS ? 'Could not read the newest scan.' : 'The newest scan is damaged or incomplete.'
        update(isShown ? null : `${what} ${s.screen ? 'Showing an earlier one.' : 'Waiting for the next one.'}`)
      }
      s.failures = 0
      s.hurry = false
      s.nudged = false
    } catch (error) {
      if (signal.aborted) return
      console.warn(`Checking ${s.site} failed:`, error)
      s.failures++
      const what = error instanceof DecoderStoppedError ? 'Could not read the newest scan.' : 'Could not reach the radar feed.'
      update(this.hears(s) ? null : `${what} Trying again shortly.`)
    }
    s.checking = false
    const wait = s.hurry ? HURRY_MS : Math.min(CHECK_MS * 2 ** Math.max(0, s.failures - 1), MAX_WAIT_MS)
    if (s.hurry) s.failures = 0
    s.hurry = false
    s.cancelWait = this.deps.after(wait, () => void this.check(s))
  }

  /**
   * Loads the newest usable scan, if there is one newer than the one held.
   * False means that the next check should look further back.
   */
  private async loadNewest(s: Session, newest: string, find: RadarDeps['latestKey']): Promise<boolean> {
    const { signal } = s.abort
    const limit = s.file ? MAX_TRIES : MAX_FIRST_TRIES
    let key: string | null = newest
    for (let tries = 0; key !== null && !(s.file && key <= s.file.id); ) {
      if (!s.unusable.has(key)) {
        if (tries++ === limit) return s.file === null
        if ((await this.load(s, key)) || signal.aborted) return true
        s.unusable.add(key)
      }
      const earlier: string | null = await find(s.site, signal, key)
      if (signal.aborted) return true
      key = earlier !== null && earlier < key ? earlier : null // Always further back, so this ends.
    }
    return true
  }

  /** Loads the last usable scan of a radar that is down, so that its true age shows. */
  private async loadLast(s: Session): Promise<void> {
    const { signal } = s.abort
    const last = await this.deps.olderKey(s.site, signal)
    if (last !== null && !signal.aborted) await this.loadNewest(s, last, this.deps.olderKey)
    s.lookedBack = true // Reached only when nothing failed on the way.
  }

  /** False when the scan itself is no good. Anything else that goes wrong is thrown. */
  private async load(s: Session, key: string): Promise<boolean> {
    const { signal } = s.abort
    for (;;) {
      try {
        const file = await this.deps.fetchScan(key, signal)
        if (signal.aborted) return false
        // Only the decoder is judged here: its errors mean a bad scan unless it stopped.
        const decoded = await this.deps.decode(file, signal).catch((error: unknown) => {
          throw error instanceof DecoderStoppedError ? error : new BadScanError(String(error), { cause: error })
        })
        if (signal.aborted) return false
        const { startMs, tilts, velocities, antennaM } = decoded
        this.showFile(s, { id: key, site: s.site, startMs, tilts, velocities, ...heightOf(antennaM) })
        return true
      } catch (error) {
        if (signal.aborted) return false
        if (error instanceof BadScanError) {
          console.warn(`Skipping ${key}:`, error)
          return false
        }
        if (!(error instanceof DecoderStoppedError)) throw error
        const stops = (s.stops.get(key) ?? 0) + 1
        s.stops.set(key, stops)
        console.warn(`${key} stopped the decoder (${stops} of ${MAX_STOPS}):`, error)
        if (stops >= MAX_STOPS) return false
        if (stops > 1) throw error // Once more right away, then wait for the next check.
      }
    }
  }
}

const isLater = (a: { startMs: number }, b: { startMs: number }): boolean => a.startMs > b.startMs + SAME_SCAN_MS
const heightOf = (antennaM: number | undefined) => (antennaM === undefined ? {} : { antennaM })

const infoOf = ({ id, site, startMs, tilts, antennaM }: HeldScan, isLive: boolean): ScanInfo => ({
  site, id, startMs, ...heightOf(antennaM), ...(isLive ? { live: true as const } : {}),
  tilts: tilts.map((t) => ({ elevationDeg: t.elevationDeg, moments: Object.keys(t.byMoment) as Moment[], ...(t.far ? { far: true as const } : {}) })),
})
