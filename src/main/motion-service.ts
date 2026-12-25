import type { Movement } from '../core/level3/storms'
import { scanMotion, type ScanMotion } from '../core/products/motion'
import { limiter } from './limiter'
import { SizedCache } from './sized-cache'

const MINUTE = 60_000
/** File names have whole seconds. */
const SLACK_MS = 2000
/** Longer than any scan. */
const MAX_AGE_MS = 20 * MINUTE
/** By then the file of a scan has come, or never will. */
const SETTLED_MS = 30 * MINUTE
const AT_ONCE = 4
const KEEP = 500

/** `beforeMs`: when the scan before it began, or null when that is not known. */
export interface PastScan { site: string; startMs: number; beforeMs: number | null }

export interface MotionDeps {
  /** How each storm moved, from the newest file in a span of time. Null when there is none. `ids` names the storms in the same order. */
  movements(site: string, fromMs: number, toMs: number, signal: AbortSignal): Promise<{ timeMs: number; movements: (Movement | null)[]; ids?: string[] } | null>
  /** The feed's time. */
  nowMs(): number
}

/** The storms' movement at the time of past scans: their average, and each storm's own. Everything is asked for once, also when two ask at the same time. */
export class MotionService {
  private abort = new AbortController()
  private readonly known = new SizedCache<{ motion: ScanMotion | null }>(KEEP, () => 1)
  private readonly working = new Map<string, Promise<ScanMotion | null>>()
  private readonly few = limiter(AT_ONCE)

  constructor(private readonly deps: MotionDeps) {}

  /** Another site was chosen, or the window was closed. */
  stop(): void {
    this.abort.abort()
    this.abort = new AbortController()
    this.known.clear()
    this.working.clear()
  }

  /** Null when the radar gave none. Rejects when trying again may help. */
  async at({ site, startMs, beforeMs }: PastScan): Promise<ScanMotion | null> {
    const name = `${site}|${startMs}`
    const known = this.known.get(name)
    if (known) return known.motion
    const running = this.working.get(name)
    if (running) return running
    const { signal } = this.abort
    const work = this.few(async () => {
      signal.throwIfAborted()
      // The radar sends no tracks once the storms are over, so an older file says nothing about this scan.
      const fromMs = Math.max(startMs - MAX_AGE_MS, beforeMs === null ? -Infinity : beforeMs - SLACK_MS)
      const found = await this.deps.movements(site, fromMs, startMs + SLACK_MS, signal)
      signal.throwIfAborted()
      const motion = scanMotion(found?.movements ?? [], found?.ids)
      const isOwn = found !== null && Math.abs(found.timeMs - startMs) <= SLACK_MS
      // Until its own file comes, the scan before has to do.
      if (isOwn || this.deps.nowMs() - startMs > SETTLED_MS) this.known.set(name, { motion })
      return motion
    }).finally(() => {
      if (this.working.get(name) === work) this.working.delete(name)
    })
    this.working.set(name, work)
    return work
  }
}
