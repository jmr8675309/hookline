import { destination } from '../core/geometry'
import { parseRotation, parseTable, parseTracks, type Polar } from '../core/level3/storms'
import type { Storm, StormStatus } from '../shared/api'
import { HttpError } from './feeds/bucket'
import { productTimeMs, sameScan } from './feeds/level3'

const CHECK_MS = 60_000
/** The table and the rotation often come some seconds after the tracks. */
const MISSING_MS = 15_000
/** Until then the scan before stays, because tornado signatures must not blink out. About a minute. */
const PATIENT_CHECKS = 5
/** Files of tracks stop coming when there are no storms, so an old one means that they are over. */
const OVER_MS = 25 * 60_000

type Status = Omit<StormStatus, 'nowMs'>
/** What has been loaded of one scan. */
interface Held {
  key: string
  tracks: ReturnType<typeof parseTracks>
  table: ReturnType<typeof parseTable> | null
  rotation: ReturnType<typeof parseRotation> | null
  /** How many times its files have been asked for. */
  checks: number
}

export interface StormDeps {
  latest(site: string, code: string, signal: AbortSignal): Promise<string | null>
  fetchFile(key: string, signal: AbortSignal): Promise<Uint8Array>
  nowMs(): number
  emit(status: StormStatus): void
  after(ms: number, run: () => void): () => void
}

/** Keeps the storm tracks, hail and rotation of one radar up to date. */
export class StormService {
  private site: string | null = null
  private abort = new AbortController()
  private cancelWait = () => {}
  private status: StormStatus | null = null
  private held: Held | null = null
  /** The last scan of which everything has arrived. */
  private complete: Status | null = null

  constructor(private readonly deps: StormDeps) {}

  select(site: string): void {
    if (site === this.site) {
      if (this.status) this.report(this.status) // The page may have reloaded.
      return
    }
    this.stop()
    this.site = site
    this.report({ ...none(site), loading: true })
    this.refresh()
  }

  /** Checks now, for example when the PC wakes up. */
  refresh(): void {
    if (!this.site) return
    this.abort.abort()
    this.cancelWait()
    this.abort = new AbortController()
    void this.check(this.site, this.abort.signal)
  }

  stop(): void {
    this.abort.abort()
    this.cancelWait()
    this.site = this.status = this.held = this.complete = null
  }

  private report(status: Status): void {
    this.status = { ...status, nowMs: this.deps.nowMs() }
    this.deps.emit(this.status)
  }

  private isRecent = (timeMs: number) => this.deps.nowMs() - timeMs <= OVER_MS

  private async check(site: string, signal: AbortSignal): Promise<void> {
    let status: Status
    try {
      const key = await this.deps.latest(site, 'NST', signal)
      status = key !== null && this.isRecent(productTimeMs(key)) ? await this.load(site, key, signal) : await this.without(site, signal)
    } catch (error) {
      if (!signal.aborted) console.warn(`Storms of ${site}:`, error)
      const old = this.status?.timeMs != null && !this.isRecent(this.status.timeMs)
      status = { ...(old || !this.status ? none(site) : this.status), loading: false, problem: 'Storm tracks could not be updated. Trying again.' }
    }
    if (signal.aborted) return
    this.report(status)
    const missing = status.timeMs !== null && (!this.held?.table || !this.held.rotation)
    this.cancelWait = this.deps.after(missing ? MISSING_MS : CHECK_MS, () => void this.check(site, signal))
  }

  /** A radar without storms sends no tracks, but still its table. One that is down sends neither. */
  private async without(site: string, signal: AbortSignal): Promise<Status> {
    const table = await this.deps.latest(site, 'NCR', signal)
    if (!signal.aborted) this.held = this.complete = null
    const works = table !== null && this.isRecent(productTimeMs(table))
    return { ...none(site), problem: works ? null : 'No storm data is coming from this radar.' }
  }

  private async load(site: string, key: string, signal: AbortSignal): Promise<Status> {
    const held: Held = this.held?.key === key ? this.held : { key, tracks: parseTracks(await this.deps.fetchFile(key, signal)), table: null, rotation: null, checks: 0 }
    // Tracks are useful without the rest. What is missing is asked for again at each check.
    const optional = <T>(code: string, parse: (file: Uint8Array) => T): Promise<T | null> =>
      this.deps.fetchFile(sameScan(key, code), signal).then(parse).catch((error: unknown) => {
        if (!signal.aborted && !(error instanceof HttpError && error.status === 404)) console.warn(`${code} of ${site}:`, error)
        return null
      })
    const [table, rotation] = await Promise.all([held.table ?? optional('NCR', parseTable), held.rotation ?? optional('NMD', parseRotation)])
    const status = build(site, held.tracks, table, rotation)
    if (signal.aborted) return status
    this.held = { ...held, table, rotation, checks: held.checks + 1 }
    if (table && rotation) this.complete = status
    else if (this.complete?.timeMs != null && this.isRecent(this.complete.timeMs) && this.held.checks <= PATIENT_CHECKS) return this.complete
    return status
  }
}

const none = (site: string): Status => ({ site, loading: false, timeMs: null, detailed: false, rotationLoaded: false, storms: [], rotations: [], problem: null })

function build(site: string, tracks: Held['tracks'], table: Held['table'], rotation: Held['rotation']): Status {
  const at = (p: Polar) => destination(tracks.lat, tracks.lon, p.azDeg, p.km)
  const storms: Storm[] = tracks.rows.map((t) => ({
    id: t.id, ...at(t), movement: t.movement, forecast: t.forecast.map((f) => ({ minutes: f.minutes, ...at(f) })), details: table?.rows.get(t.id) ?? null,
  }))
  const known = new Set(storms.map((s) => s.id))
  const rotations = (rotation?.rows ?? []).map(({ azDeg, km, ...r }) => {
    const place = at({ azDeg, km })
    if (known.has(r.storm)) return { ...r, ...place }
    const id = `Rotation ${r.number}` // So that it can be listed and picked as well.
    storms.push({ id, alone: true, ...place, movement: null, forecast: [], details: null })
    return { ...r, storm: id, ...place }
  })
  const missing = [table ? '' : 'Hail details', rotation ? '' : 'Rotation'].filter(Boolean).join(' and ')
  return { site, loading: false, timeMs: tracks.timeMs, detailed: table !== null, rotationLoaded: rotation !== null, storms, rotations, problem: missing ? `${missing} missing for the newest scan. Trying again.` : null }
}
