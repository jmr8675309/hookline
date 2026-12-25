import { infoOf } from '../core/products/catalog'
import type { Asked } from '../core/types'
import type { FrameAnswer, FrameInfo, Picture } from '../shared/api'
import { FIRST_KEPT, LOOP_LENGTHS, type KeptSettings } from '../shared/kept'
import { retryWait } from './retry'

const AT_ONCE = 6
/** How soon the list of past scans is asked for again when that failed. */
const RETRY_MS = 5000
/** For pictures that a better one can still replace. The radar's own products come up to half a minute after the scan. */
const AGAIN_MS = 25_000
/** The largest sweep: 720 beams of 1832 gates, two bytes each. National grids are cut to about the same. */
const PICTURE_BYTES = 720 * 1832 * 2
const MOST_BYTES = 440_000_000
/** The lengths to choose from, in scans. */
export const LENGTHS = LOOP_LENGTHS

/** How many scans fit in memory with this many different products. */
export const mostScans = (products: number): number => Math.floor(MOST_BYTES / PICTURE_BYTES / Math.max(1, products))

export interface PlayerFrame extends FrameInfo {
  state: 'waiting' | 'ready' | 'broken'
  /** What has arrived. Null when that scan has no such picture. */
  pictures: Map<Asked, Picture | null>
  /** Why there is no picture, where that is known. */
  whys: Map<Asked, string>
  /** What has arrived but is not final, so it is asked for again. */
  early: Set<Asked>
  /** The scan still being made. The app draws it itself, so nothing is loaded for it. */
  live?: true
}
export interface PlayerView { products: readonly Asked[]; elevationDeg: number; far: boolean }
/** What the user chooses about a loop, under the names it is kept by. */
export type PlayerChoice = Pick<KeptSettings, 'loopScans' | 'loopPerSecond' | 'loopHoldS'>

export interface PlayerDeps {
  list(count: number): Promise<FrameInfo[]>
  load(id: string, product: Asked, elevationDeg: number, far: boolean): Promise<FrameAnswer>
  show(frame: PlayerFrame): void
  /** Something besides its pictures is still missing, so the scan does not take its turn in a loop yet. */
  waits?(id: string): boolean
  /** Back to the newest scan, which the app draws itself. */
  live(): void
  /** Something the loop bar shows has changed. */
  changed(): void
}

/**
 * Plays the last scans of a site. Nothing is loaded until someone asks for a past
 * scan. While `following`, the app shows the newest scan and draws it itself.
 */
export class Player {
  frames: PlayerFrame[] = []
  /** The scan on screen. */
  at: string | null = null
  playing = false
  /** How many scans a loop shows in a second. */
  perSecond: number
  /** How much longer than the others the newest scan stays on screen before the loop starts over, in seconds. */
  holdS: number
  /** As chosen. See `count`. */
  private chosenCount: number
  private newest: string | null = null
  /** When the newest scan began, if the radar is still making it. */
  private liveSince: number | null = null
  private open = false
  private view: PlayerView | null = null
  /** Goes up when another site is chosen, so that nothing from the old one counts. */
  private era = 0
  private listing = 0
  private readonly loading = new Set<string>()
  /** Loads that failed or were not final a moment ago, until their timer is over. */
  private readonly resting = new Map<string, ReturnType<typeof setTimeout>>()
  /** Loads that failed and have not worked since. */
  private readonly missed = new Set<string>()
  /** How many times in a row each of them has failed, which decides how long it rests. */
  private readonly failures = new Map<string, number>()
  private listFailed = false
  private playTimer: ReturnType<typeof setTimeout> | undefined
  /** When the scan on screen was due, while a loop plays. The next one is timed from this and not from the end of the drawing, or the loop would be slower than the speed that was chosen. */
  private due = 0
  private listTimer: ReturnType<typeof setTimeout> | undefined
  /** Moves asked for before the list had arrived. */
  private owedSteps = 0

  /** `first`: the length, the speed and the hold that were chosen before, as they were kept. */
  constructor(private readonly deps: PlayerDeps, first: PlayerChoice = FIRST_KEPT) {
    this.chosenCount = first.loopScans
    this.perSecond = first.loopPerSecond
    this.holdS = first.loopHoldS
  }

  /** How many scans the loop holds: as chosen, unless that many would not fit in memory. */
  get count(): number {
    return LENGTHS.findLast((n) => n <= Math.min(this.chosenCount, this.most)) ?? LENGTHS[0]!
  }

  get most(): number {
    return mostScans(this.view?.products.length ?? 1)
  }

  get following(): boolean {
    return !this.playing && this.at === this.newest
  }

  /** Past scans take turns on screen. False until there are some to show. */
  get cycling(): boolean {
    return this.playing && this.frames.filter((f) => this.stateOf(f) === 'ready').length > 1
  }

  stateOf(f: PlayerFrame): PlayerFrame['state'] {
    return f.state === 'ready' && this.deps.waits?.(f.id) ? 'waiting' : f.state
  }

  /** The list of past scans was asked for and is not there yet. */
  get finding(): boolean {
    return this.open && this.frames.length === 0
  }

  /** The past scan on screen, or the newest one while a loop plays. */
  get here(): PlayerFrame | undefined {
    return this.frames.find((f) => f.id === this.at)
  }

  /** Loading it failed, and has not worked since. */
  failed(id: string, product: Asked): boolean {
    return this.view !== null && this.missed.has(this.keyOf(id, product))
  }

  /** The app now shows this scan as the newest one. `liveSince` is its start while the radar is still making it. */
  newScan(id: string, liveSince: number | null = null): void {
    const followed = this.following
    // One more circle of the scan that was already there.
    const grown = liveSince !== null && this.liveSince === liveSince
    if (grown && this.at === this.newest) this.at = id
    this.newest = id
    this.liveSince = liveSince
    if (followed) this.at = id
    if (grown) this.placeLive()
    // A list from before the first file was known holds no past scans.
    if (this.open && (!grown || this.frames.every((f) => f.live))) void this.refresh()
    this.deps.changed()
  }

  setView(view: PlayerView): void {
    const old = this.view
    const turned = old?.elevationDeg !== view.elevationDeg || old.far !== view.far
    if (old && !turned && old.products.length === view.products.length && view.products.every((p) => old.products.includes(p))) return
    const count = this.count
    this.view = view
    this.missed.clear()
    this.failures.clear()
    const useful = new Set(this.frames.flatMap((f) => view.products.map((p) => this.keyOf(f.id, p))))
    for (const key of this.loading) if (!useful.has(key)) this.loading.delete(key)
    // Maps whose product stays the same keep their pictures.
    for (const f of this.frames) {
      for (const p of f.pictures.keys()) {
        if (view.products.includes(p) && !(turned && infoOf(p).per === 'tilt')) continue
        f.pictures.delete(p)
        f.early.delete(p)
      }
      this.judge(f)
    }
    if (this.open && count !== this.count) void this.refresh()
    this.fill()
    this.deps.changed()
  }

  setCount(count: number): void {
    this.chosenCount = count
    if (this.open) void this.refresh()
    this.deps.changed()
  }

  toggle(): void {
    if (this.newest === null) return
    this.playing = !this.playing
    clearTimeout(this.playTimer)
    if (this.playing) {
      this.begin()
      this.due = performance.now()
      this.next()
    } else if (this.following) this.deps.live() // The product may have changed meanwhile.
    this.deps.changed()
  }

  step(by: 1 | -1): void {
    if (this.newest === null) return
    const wasPlaying = this.playing
    this.pause()
    if (this.begin()) this.owedSteps += by
    const found = this.frames.findIndex((f) => f.id === this.at)
    const here = found < 0 ? this.frames.length : found // A new scan can be on screen before it is listed.
    for (let i = here + by; this.frames[i]; i += by) {
      if (this.frames[i]!.state !== 'broken') return this.goTo(this.frames[i]!.id)
    }
    // Nowhere to go, but it may have stopped playing.
    if (wasPlaying && this.following) this.deps.live()
    this.deps.changed()
  }

  goTo(id: string): void {
    const frame = this.frames.find((f) => f.id === id)
    if (!frame) return
    this.pause()
    this.at = id
    if (id === this.newest && frame.state !== 'ready') this.deps.live()
    else this.present(frame)
    this.fill()
    this.deps.changed()
  }

  goLive(): void {
    if (this.newest === null) return
    this.pause()
    this.owedSteps = 0
    this.at = this.newest // Also when the list of scans could not be loaded.
    this.deps.live()
    this.deps.changed()
  }

  /** Another site was chosen, or none. */
  reset(): void {
    this.era++
    for (const timer of this.resting.values()) clearTimeout(timer)
    for (const held of [this.loading, this.resting, this.missed, this.failures]) held.clear()
    this.listFailed = false
    clearTimeout(this.playTimer)
    clearTimeout(this.listTimer)
    this.listing++
    this.frames = []
    this.at = this.newest = this.liveSince = null
    this.open = this.playing = false
    this.owedSteps = 0
    this.deps.changed()
  }

  /** The PC has its connection back. What failed is asked for again now, and its waits start short again. */
  online(): void {
    this.failures.clear()
    for (const key of this.missed) {
      clearTimeout(this.resting.get(key))
      this.resting.delete(key)
    }
    if (this.listFailed) void this.refresh()
    this.fill()
  }

  private pause(): void {
    this.playing = false
    clearTimeout(this.playTimer)
  }

  /** True when the list still has to arrive. */
  private begin(): boolean {
    if (!this.open) {
      this.open = true
      void this.refresh()
    }
    return this.frames.length === 0
  }

  private async refresh(): Promise<void> {
    const mine = ++this.listing
    clearTimeout(this.listTimer)
    let list: FrameInfo[]
    try {
      list = await this.deps.list(this.count)
    } catch (error) {
      console.warn('Loop:', error)
      if (mine !== this.listing) return
      this.listFailed = true
      this.listTimer = setTimeout(() => void this.refresh(), RETRY_MS)
      return
    }
    if (mine !== this.listing) return
    this.listFailed = false
    const known = new Map(this.frames.map((f) => [f.id, f]))
    this.frames = list.map((f) => known.get(f.id) ?? { ...f, state: 'waiting', pictures: new Map(), whys: new Map(), early: new Set() })
    this.placeLive()
    const oldest = this.frames[0]
    if (oldest && this.at !== this.newest && !this.frames.some((f) => f.id === this.at)) {
      this.at = oldest.id
      this.present(oldest)
    }
    while (this.owedSteps !== 0 && this.frames.length > 0) {
      const by = this.owedSteps > 0 ? 1 : -1
      this.owedSteps -= by
      this.step(by)
    }
    this.fill()
    this.deps.changed()
  }

  /** A scan still being made gets the newest place, and has no other. */
  private placeLive(): void {
    const listed = this.frames.length > 0
    // The list can hold it too, under the name it had then.
    this.frames = this.frames.filter((f) => !f.live && f.startMs !== this.liveSince)
    if (this.liveSince === null || this.newest === null || !listed) return
    this.frames.push({ id: this.newest, startMs: this.liveSince, state: 'ready', pictures: new Map(), whys: new Map(), early: new Set(), live: true })
  }

  /** Loads that came back empty-handed do not hold up the other maps. */
  private judge(f: PlayerFrame): void {
    if (f.live) return
    const all = this.view?.products ?? []
    const settled = all.length > 0 && all.every((p) => f.pictures.has(p) || this.missed.has(this.keyOf(f.id, p)))
    if (settled && [...f.pictures.values()].some((p) => p !== null)) f.state = 'ready'
    else f.state = settled && f.early.size === 0 && all.every((p) => f.pictures.has(p)) ? 'broken' : 'waiting'
  }

  private keyOf(id: string, product: Asked): string {
    const { elevationDeg, far } = this.view!
    return infoOf(product).per === 'tilt' ? `${id}|${product}|${elevationDeg}|${far}` : `${id}|${product}`
  }

  private rest(key: string, ms: number): void {
    clearTimeout(this.resting.get(key))
    this.resting.set(key, setTimeout(() => {
      this.resting.delete(key)
      this.fill()
    }, ms))
  }

  /** Starts loading what is missing: the scan on screen first, then newest to oldest. After that, what is not final. */
  private fill(): void {
    const { view, era } = this
    if (!view) return
    const order = this.frames.filter((f) => !f.live).reverse()
    order.sort((a, b) => Number(b.id === this.at) - Number(a.id === this.at))
    const all = order.flatMap((f) => view.products.map((product) => ({ f, product, key: this.keyOf(f.id, product), early: f.early.has(product) })))
    const wanted = all.filter(({ f, product, key, early }) => {
      if (this.loading.has(key) || (f.pictures.has(product) && !early)) return false
      // What was dropped and is wanted anew does not have to wait.
      return !this.resting.has(key) || !(early || this.missed.has(key))
    })
    wanted.sort((a, b) => Number(a.early) - Number(b.early))
    for (const { f, product, key } of wanted) {
      if (this.loading.size >= AT_ONCE) return
      this.loading.add(key)
      // Another product or tilt may have been chosen by the time the answer comes.
      const counts = () => era === this.era && this.view!.products.includes(product) && this.keyOf(f.id, product) === key
      this.deps.load(f.id, product, view.elevationDeg, view.far).then(
        ({ picture, final, none }) => {
          if (!counts()) return
          f.pictures.set(product, picture)
          if (none === undefined) f.whys.delete(product)
          else f.whys.set(product, none)
          this.missed.delete(key)
          this.failures.delete(key)
          if (final) f.early.delete(product)
          else {
            f.early.add(product)
            this.rest(key, AGAIN_MS)
          }
        },
        (error) => {
          if (!counts()) return
          console.warn('Loop:', error)
          this.missed.add(key)
          const failures = (this.failures.get(key) ?? 0) + 1
          this.failures.set(key, failures)
          this.rest(key, retryWait(failures))
        }
      ).finally(() => {
        if (!counts()) return
        this.loading.delete(key)
        this.judge(f)
        if (f.id === this.at && !this.following) this.present(f)
        this.fill()
        this.deps.changed()
      })
    }
  }

  private present(f: PlayerFrame): void {
    if (f.live) this.deps.live()
    else this.deps.show(f)
  }

  private next(): void {
    if (!this.playing) return
    const ready = this.frames.filter((f) => this.stateOf(f) === 'ready')
    let wait = 1000 / this.perSecond
    if (ready.length > 1) {
      const f = ready[(ready.findIndex((r) => r.id === this.at) + 1) % ready.length]!
      this.at = f.id
      this.present(f)
      this.deps.changed()
      if (f === ready.at(-1)) wait += this.holdS * 1000
    }
    this.due += wait
    // A computer that cannot keep up shows the scans as fast as it can, and does not hurry through some to catch up.
    const now = performance.now()
    if (this.due < now) this.due = now
    this.playTimer = setTimeout(() => this.next(), this.due - now)
  }
}
