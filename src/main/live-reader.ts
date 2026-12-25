import type { LiveTilts } from '../core/live-scan'
import type { LiveProgress } from './decode-worker'
import type { LiveScan } from './feeds/live'

export interface LiveReaderDeps {
  /** Null when no circle has been completed since `known`. Must always use the same thread, which remembers what it has read. */
  read(pieces: Uint8Array[], known: LiveProgress, signal: AbortSignal): Promise<LiveTilts | null>
  report(site: string, scan: LiveTilts): void
}

const NOTHING = { name: '', circles: 0, finished: false }

/** Reads the pieces that LiveFeed brings, one job at a time, and passes on every new circle. */
export class LiveReader {
  private waiting: LiveScan[] = []
  private busy = false
  private known = NOTHING
  private abort = new AbortController()

  constructor(private readonly deps: LiveReaderDeps) {}

  receive(scan: LiveScan): void {
    // Of one scan only the newest state counts. The end of the scan before it still does.
    if (this.waiting.at(-1)?.name === scan.name) this.waiting.pop()
    this.waiting.push(scan)
    if (!this.busy) void this.run(this.abort.signal)
  }

  stop(): void {
    this.abort.abort()
    this.abort = new AbortController()
    this.waiting = []
    this.busy = false
    this.known = NOTHING
  }

  private async run(signal: AbortSignal): Promise<void> {
    this.busy = true
    while (this.waiting.length > 0) {
      const { site, name, pieces } = this.waiting.shift()!
      const { circles, finished } = this.known.name === name ? this.known : NOTHING
      try {
        const scan = await this.deps.read(pieces, { circles, finished }, signal)
        if (signal.aborted) return
        if (!scan) continue
        this.known = { name, circles: scan.circles, finished: scan.finished }
        this.deps.report(site, scan)
      } catch (error) {
        if (signal.aborted) return
        console.warn(`Live scan of ${site}:`, error) // The normal file will come.
      }
    }
    this.busy = false
  }
}
