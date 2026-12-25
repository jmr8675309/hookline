import type { Motion } from '../core/products/motion'

const AT_ONCE = 4
const RETRY_MS = 5000
/** More past scans than the longest loop has. */
const KEEP = 90

export interface PastMotionDeps<M extends Motion = Motion> {
  ask(scanId: string): Promise<M | null>
  /** An answer came, or a failure. */
  changed(scanId: string): void
}

/** How the storms moved at the time of each past scan. `M` can say more than their average, as the movement of each storm. */
export class PastMotions<M extends Motion = Motion> {
  private readonly held = new Map<string, M | null>()
  private readonly asking = new Set<string>()
  private readonly missed = new Set<string>()
  /** Failed a moment ago, until their timer is over. */
  private readonly resting = new Map<string, ReturnType<typeof setTimeout>>()
  private wanted: readonly string[] = []
  /** Goes up when another site is chosen, so that nothing from the old one counts. */
  private era = 0

  constructor(private readonly deps: PastMotionDeps<M>) {}

  /** Null when the radar gave none then. Undefined while that is not known. */
  of(scanId: string): M | null | undefined {
    return this.held.get(scanId)
  }

  /** Asking failed, and has not worked since. */
  failed(scanId: string): boolean {
    return this.missed.has(scanId)
  }

  /** The scans it is needed for, most urgent first. */
  want(scanIds: readonly string[]): void {
    this.wanted = scanIds
    if (scanIds.length === 0) {
      for (const timer of this.resting.values()) clearTimeout(timer)
      this.resting.clear()
    }
    this.fill()
  }

  clear(): void {
    this.era++
    this.want([])
    for (const all of [this.held, this.asking, this.missed]) all.clear()
  }

  private fill(): void {
    for (const id of this.wanted) {
      if (this.asking.size >= AT_ONCE) return
      if (this.held.has(id) || this.asking.has(id) || this.resting.has(id)) continue
      this.asking.add(id)
      const { era } = this
      const done = () => {
        this.asking.delete(id)
        this.fill()
        this.deps.changed(id)
      }
      this.deps.ask(id).then((motion) => {
        if (era !== this.era) return
        this.held.set(id, motion)
        this.missed.delete(id)
        if (this.held.size > KEEP) this.held.delete([...this.held.keys()].find((k) => !this.wanted.includes(k)) ?? '')
        done()
      }, (error) => {
        if (era !== this.era) return
        console.warn('Storm movement:', error)
        this.missed.add(id)
        this.resting.set(id, setTimeout(() => {
          this.resting.delete(id)
          this.fill()
        }, RETRY_MS))
        done()
      })
    }
  }
}
