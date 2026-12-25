import type { Flash, SatelliteBand, SatelliteImage } from '../core/satellite'
import type { FlashAnswer, SkyAnswer } from '../shared/api'

/** New pictures come every 5 minutes, new lightning every 20 seconds. */
const IMAGE_AGAIN_MS = 60_000
const FLASHES_AGAIN_MS = 30_000
const RETRY_MS = 15_000
/** As far as a picture may be from a scan. The same as in feeds/goes.ts. */
const MAX_GAP_MS = 20 * 60_000
/** The newest picture comes some minutes after its time, and in Alaska every 10 minutes. */
const MAX_AGE_MS = 40 * 60_000
/** A lightning file ends every 20 seconds, so when the newest one is older than this, none are coming. */
const MAX_FLASH_GAP_MS = 5 * 60_000
/** More past scans than the longest loop has. */
const KEEP = 90

export interface SkyWish {
  site: string
  band: SatelliteBand | null
  lightning: boolean
  /** When the past scan on screen began. Null for the newest. */
  atMs: number | null
}
export interface SkyDeps {
  image(site: string, band: SatelliteBand, atMs: number | null): Promise<SkyAnswer>
  flashes(site: string, atMs: number | null): Promise<FlashAnswer | null>
  changed(): void
  /** The feed's time. */
  nowMs(): number
}
export interface SkyLook {
  image: SatelliteImage | null
  flashes: Flash[]
  /** What someone who asked for it should know. */
  problem: string | null
}

type When = number | null

/** An answer, and the time that it was asked for. The newest one gets old when someone looks at the past for a while. */
interface Got<T> { answer: T; forMs: number }

/** One kind of thing, for the newest scan and for past ones. Loads one at a time. */
class Track<T> {
  readonly held = new Map<When, T>()
  /** The times that could not be loaded. */
  readonly failed = new Set<When>()
  /** When the newest one, or one that failed, may be asked for again. */
  private readonly due = new Map<When, number>()
  private readonly queue: When[] = []
  private subject = ''
  private at: When = null
  private busy = false
  private era = 0
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly againMs: number, private readonly load: (at: When) => Promise<T>, private readonly changed: () => void) {}

  /** Another `subject` drops everything. An empty one asks for nothing. */
  want(subject: string, at: When): void {
    if (subject !== this.subject) {
      this.subject = subject
      this.era++
      for (const all of [this.held, this.failed, this.due]) all.clear()
      this.queue.length = 0
      this.busy = false
      clearTimeout(this.timer)
    } else if (at === this.at) return
    this.at = at
    if (subject) this.ask()
  }

  /** For what is on screen: now, or as soon as it is due. */
  private ask(): void {
    clearTimeout(this.timer)
    const { at } = this
    if ((at !== null && this.held.has(at)) || this.queue.includes(at)) return
    const wait = (this.due.get(at) ?? 0) - performance.now()
    if (wait > 0) {
      this.timer = setTimeout(() => this.ask(), wait)
      return
    }
    this.queue.push(at)
    this.next()
  }

  private next(): void {
    if (this.busy || this.queue.length === 0) return
    // What is on screen first.
    const here = this.queue.indexOf(this.at)
    const at = this.queue[here < 0 ? 0 : here]!
    this.busy = true
    const { era } = this
    const done = (ok: boolean) => {
      this.busy = false
      this.queue.splice(this.queue.indexOf(at), 1)
      if (ok) this.failed.delete(at)
      else this.failed.add(at)
      if (ok && at !== null) this.due.delete(at)
      else this.due.set(at, performance.now() + (ok ? this.againMs : RETRY_MS))
      this.ask()
      this.changed()
      this.next()
    }
    this.load(at).then((value) => {
      if (era !== this.era) return
      this.held.delete(at)
      this.held.set(at, value)
      if (this.held.size > KEEP) this.held.delete([...this.held.keys()].find((k) => k !== null)!)
      done(true)
    }, (error) => {
      if (era !== this.era) return
      console.warn('Satellite:', error)
      done(false)
    })
  }
}

/** The satellite picture and the lightning that belong to the scan on screen. */
export class Sky {
  private wish: SkyWish = { site: '', band: null, lightning: false, atMs: null }
  private readonly images: Track<Got<SkyAnswer>>
  private readonly flashes: Track<Got<FlashAnswer | null>>

  constructor(private readonly deps: SkyDeps) {
    const got = async <T>(at: When, asked: Promise<T>): Promise<Got<T>> => {
      const forMs = at ?? deps.nowMs()
      return { answer: await asked, forMs }
    }
    this.images = new Track(IMAGE_AGAIN_MS, (at) => got(at, deps.image(this.wish.site, this.wish.band!, at)), deps.changed)
    this.flashes = new Track(FLASHES_AGAIN_MS, (at) => got(at, deps.flashes(this.wish.site, at)), deps.changed)
  }

  want(wish: SkyWish): void {
    this.wish = wish
    this.images.want(wish.band && wish.site ? `${wish.site}|${wish.band}` : '', wish.atMs)
    this.flashes.want(wish.lightning ? wish.site : '', wish.atMs)
  }

  look(): SkyLook {
    const problems: string[] = []
    const { band, lightning, site, atMs } = this.wish
    let image: SatelliteImage | null = null
    if (band && site) {
      const held = this.images.held.get(atMs)
      if (held && 'none' in held.answer) problems.push(held.answer.none)
      else {
        image = held && 'image' in held.answer ? held.answer.image : this.nearest()
        const isOld = (atMs: number) => image !== null && atMs - image.startMs > MAX_AGE_MS
        const wasOld = held && isOld(held.forMs)
        if (atMs === null && isOld(this.deps.nowMs())) image = null
        if (atMs === null && wasOld) problems.push('The newest satellite picture is too old to show.')
        else if (this.images.failed.has(atMs)) problems.push('Could not load the satellite picture. Trying again.')
        else if (!image) problems.push('Loading the satellite picture')
      }
    }
    let flashes: Flash[] = []
    if (lightning && site) {
      const held = this.flashes.held.get(atMs)
      const answer = held?.answer
      if (answer === null) problems.push('The satellites do not watch for lightning here.')
      else if (this.flashes.failed.has(atMs)) problems.push('Could not load lightning. Trying again.')
      else if (!held || !answer) problems.push('Loading lightning')
      // Without this, an empty map would look like no lightning.
      else if (answer.newestMs === null || held.forMs - answer.newestMs > MAX_FLASH_GAP_MS) {
        problems.push(atMs === null ? 'No lightning data is coming from the satellite.' : 'There is no lightning data for this time.')
      } else if (atMs === null && this.deps.nowMs() - answer.newestMs > MAX_FLASH_GAP_MS) problems.push('Loading lightning')
      flashes = answer?.flashes ?? []
    }
    return { image, flashes, problem: problems.join(' ') || null }
  }

  /** While the right one is on its way. Its own time stands beside it on screen. */
  private nearest(): SatelliteImage | null {
    const at = this.wish.atMs ?? this.deps.nowMs()
    const gap = (i: SatelliteImage) => Math.abs(i.startMs - at)
    const near = [...this.images.held.values()].flatMap(({ answer: a }) => ('image' in a && gap(a.image) <= MAX_GAP_MS ? [a.image] : []))
    return near.sort((a, b) => gap(a) - gap(b))[0] ?? null
  }
}
