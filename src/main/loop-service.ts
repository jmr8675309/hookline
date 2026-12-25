import { MOMENTS, isMoment } from '../core/moments'
import { isWholeScan, type FromScan } from '../core/products/make'
import type { ScanIndex } from '../core/past-scan'
import type { Asked, GridProduct, MomentSweep, Official } from '../core/types'
import type { FrameAnswer, FrameInfo } from '../shared/api'
import { DecoderStoppedError } from './decode-pool'
import type { PastPictures } from './decode-worker'
import { BadScanError, scanTimeMs } from './feeds/level2'
import type { PastScan } from './motion-service'
import { isGrid, isOfficial, type Found } from './product-service'
import { SizedCache } from './sized-cache'

/**
 * For all pictures together, asked for or not. One tilt with all it measures is about 11 MB, and
 * one picture of it 2 to 3 MB.
 */
const CACHE_BYTES = 500_000_000
/**
 * What was asked for may fill all but this share. The other measurements of a tilt come out of
 * the same records at no cost, and they stay for as long as there is room: a loop of up to about
 * 44 scans fits with all six of one tilt, so that it can change its product without reading a
 * scan again. When room runs short, the pictures of a scan that has left the loop and of a tilt
 * that the page has left go first, then the ones that came along unasked, those that came longest
 * ago before the others. So they can never push out a picture that was asked for of the loop and
 * the tilt on screen. This share is the least they get, and all they get for a loop too long to
 * fit with all six: there they would fill the memory and still not save one reading.
 */
const SPARE_SHARE = 0.1
/** A few kilobytes each. Enough for the longest loops of several radars. */
const INDEXES = 400

export interface LoopDeps {
  /** The newest scan file that the app has loaded. */
  newestKey(): string | null
  /** The scan on screen. While it is being made it has no file yet. */
  onScreen(): FrameInfo | null
  /** A picture of the scan on screen. */
  fromScreen(product: Asked, elevationDeg: number, far: boolean): Promise<Found | null>
  /** The last `count` scans up to and including `newest`, oldest first. */
  keysUpTo(newest: string, count: number, signal: AbortSignal): Promise<string[]>
  fetchScan(key: string, signal: AbortSignal): Promise<Uint8Array>
  /** `index`: what an earlier reading of the same scan found, so that this one need not unpack all of it. */
  decode(site: string, file: Uint8Array, products: FromScan[], elevationDeg: number, far: boolean, signal: AbortSignal, index?: ScanIndex): Promise<PastPictures>
  /** What does not come out of the scan file. */
  fromFeed(site: string, product: Official | GridProduct, scanMs: number, elevationDeg: number): Promise<Found>
}

interface Held {
  /** Null when the scan has no such picture. */
  sweep: MomentSweep | null
  antennaM?: number
  /** The scan it is of. */
  id: string
  /** The tilt it is of: see `tiltOf`. Null when it is made of the whole scan. */
  tilt: string | null
}
interface Session {
  site: string
  abort: AbortController
  /** The page may only ask for scans that it was given. */
  files: Set<string>
  /** Scans without a file that were given out, and when they began. */
  unfiled: Map<string, number>
  /** Counts the requests for a list, because an older one can be answered last. */
  lists: number
  /** The last list of files, and the one before them. It stays true for as long as its newest scan is the newest. */
  known: { newest: string; count: number; keys: string[] } | null
  unusable: Set<string>
  /** What the page has asked for lately. A scan is read once for all of it. */
  wanted: Set<FromScan>
  /** The tilt that the page asked for last. All its maps show the same one. */
  tilt: string | null
  /** What the pictures made of the scan read last take together. Zero before the first one. */
  scanBytes: number
  working: Map<string, Promise<Map<string, Held> | null>>
}

/** Gives any product of each of the last scans of a site. */
export class LoopService {
  private session: Session | null = null
  /** What the page asked for. */
  private readonly cache: SizedCache<Held>
  /** What came along with it. It has the room that `cache` leaves: see `fit`. */
  private readonly spare: SizedCache<Held>
  /** Where the tilts are in each scan file that was read whole. Files never change, so this outlasts a change of radar. */
  private readonly indexes = new Map<string, ScanIndex>()

  constructor(private readonly deps: LoopDeps, private readonly maxBytes = CACHE_BYTES) {
    this.cache = new SizedCache(maxBytes * (1 - SPARE_SHARE), bytesOf)
    this.spare = new SizedCache(maxBytes, bytesOf)
  }

  select(site: string): void {
    if (this.session?.site === site) return
    this.stop()
    this.session = {
      site, abort: new AbortController(), files: new Set(), unfiled: new Map(), lists: 0, known: null, unusable: new Set(), wanted: new Set(), tilt: null, scanBytes: 0, working: new Map(),
    }
  }

  /** What all the pictures held take together. */
  get bytes(): number {
    return this.cache.size + this.spare.size
  }

  stop(): void {
    this.session?.abort.abort()
    this.session = null
    this.cache.clear()
    this.spare.clear()
  }

  /** Ends with the scan on screen, also when that has no file yet. */
  async list(count: number): Promise<FrameInfo[]> {
    const s = this.session
    if (!s) return []
    const mine = ++s.lists
    const newest = this.deps.newestKey()
    let keys: string[] = []
    if (newest !== null) {
      if (s.known?.newest !== newest || s.known.count !== count) s.known = { newest, count, keys: await this.deps.keysUpTo(newest, count + 1, s.abort.signal) }
      keys = s.known.keys.slice(-count)
    }
    const screen = this.deps.onScreen()
    const unfiled = screen && !keys.includes(screen.id) ? { id: screen.id, startMs: screen.startMs } : null // Without its sweeps.
    if (unfiled) keys = keys.slice(-(count - 1))
    if (mine === s.lists) {
      s.files = new Set(keys)
      if (unfiled) s.unfiled.set(unfiled.id, unfiled.startMs)
      s.wanted.clear()
    }
    return [...keys.map((id) => ({ id, startMs: scanTimeMs(id) })), ...(unfiled ? [unfiled] : [])]
  }

  /** When a scan that the page was given began, and the one before it, which need not be in the list. */
  scan(id: string): PastScan {
    const s = this.session
    const startMs = s?.files.has(id) ? scanTimeMs(id) : s?.unfiled.get(id)
    if (!s || startMs === undefined) throw new Error('That scan is not in the loop')
    const earlier = (s.known?.keys ?? []).map(scanTimeMs).filter((ms) => ms < startMs)
    return { site: s.site, startMs, beforeMs: earlier.length > 0 ? Math.max(...earlier) : null }
  }

  /** Rejects when trying again may help. */
  async frame(id: string, product: Asked, elevationDeg: number, far: boolean): Promise<FrameAnswer> {
    const s = this.session
    if (!s || !(s.files.has(id) || s.unfiled.has(id))) throw new Error('That scan is not in the loop')
    if (id === this.deps.onScreen()?.id) {
      // The newest national map can be days younger than the last scan of a radar that is down.
      const found = await (isGrid(product) ? this.deps.fromFeed(s.site, product, this.scan(id).startMs, elevationDeg) : this.deps.fromScreen(product, elevationDeg, far))
      // Without a file the radar is still making it, or its file is about to come.
      return { ...answerOf(found), final: s.files.has(id) && (found?.final ?? true) }
    }
    if (!s.files.has(id)) return NONE // The scan being made has gone on since.
    if (isOfficial(product) || isGrid(product)) {
      const found = await this.deps.fromFeed(s.site, product, scanTimeMs(id), elevationDeg)
      return { ...answerOf(found), final: found.final }
    }
    s.tilt = tiltOf(elevationDeg, far)
    const name = nameOf(id, product, elevationDeg, far)
    let held = this.held(name)
    while (!held) {
      if (s.unusable.has(id)) return NONE
      s.wanted.add(product)
      const view = `${id}|${tiltOf(elevationDeg, far)}`
      let work = s.working.get(view)
      if (!work) {
        work = this.load(s, id, elevationDeg, far).finally(() => s.working.delete(view))
        s.working.set(view, work)
      }
      // That may have begun before anyone wanted this product. Then it is read once more.
      held = (await work)?.get(name)
      if (held) this.held(name) // It may have come along unasked. Now it is asked for.
    }
    const { sweep, antennaM } = held
    return sweep ? { picture: { sweep, ...(antennaM === undefined ? {} : { antennaM }) }, final: true } : NONE
  }

  /** A picture that came along and is asked for now moves to where it stays. */
  private held(name: string): Held | undefined {
    const kept = this.cache.get(name)
    if (kept) return kept
    const along = this.spare.take(name)
    if (along) this.cache.set(name, along)
    return along
  }

  /**
   * Keeps both kinds together within the limit. The pictures of a scan that has left the loop, and
   * of a tilt that the page has left, go first, those that nobody asked for before the others.
   * Then goes what nobody asked for of the loop and the tilt on screen.
   */
  private fit(s: Session): void {
    const left = ({ id, tilt }: Held) => !s.files.has(id) || (tilt !== null && tilt !== s.tilt)
    // A loop too long to fit with all its measurements reads every scan again for another product
    // whatever came along, so there it gets its share and no more.
    const whole = s.files.size * s.scanBytes <= this.maxBytes
    const room = () => (whole ? this.maxBytes - this.cache.size : this.maxBytes * SPARE_SHARE)
    this.spare.trim(room(), left)
    if (whole) this.cache.trim(this.maxBytes - this.spare.size, left)
    this.spare.trim(room())
  }

  private remember(id: string, index: ScanIndex): void {
    this.indexes.delete(id)
    this.indexes.set(id, index)
    for (const oldest of this.indexes.keys()) {
      if (this.indexes.size <= INDEXES) break
      this.indexes.delete(oldest)
    }
  }

  private async load(s: Session, id: string, elevationDeg: number, far: boolean): Promise<Map<string, Held> | null> {
    const { signal } = s.abort
    try {
      const file = await this.deps.fetchScan(id, signal)
      // Only now, because the page asks for all its pictures of a scan in one go.
      const wanted = [...s.wanted]
      // The other measurements of a tilt cost nothing more to read.
      const along = new Set<FromScan>(wanted.some(isMoment) ? MOMENTS.filter((m) => !s.wanted.has(m)) : [])
      const products = [...wanted, ...along]
      const { sweeps, antennaM, index } = await this.deps.decode(s.site, file, products, elevationDeg, far, signal, this.indexes.get(id)).catch((error: unknown) => {
        throw error instanceof DecoderStoppedError || signal.aborted ? error : new BadScanError(String(error), { cause: error })
      })
      signal.throwIfAborted()
      if (index) this.remember(id, index)
      const made = new Map<string, Held>()
      for (const product of products) {
        const name = nameOf(id, product, elevationDeg, far)
        const held = { sweep: sweeps[product] ?? null, ...(antennaM === undefined ? {} : { antennaM }), id, tilt: isWholeScan(product) ? null : tiltOf(elevationDeg, far) }
        made.set(name, held)
        const into = along.has(product) ? this.spare : this.cache
        into.set(name, held)
      }
      s.scanBytes = [...made.values()].reduce((sum, held) => sum + bytesOf(held), 0)
      this.fit(s)
      return made
    } catch (error) {
      if (!(error instanceof BadScanError)) throw error
      console.warn(`Leaving ${id} out of the loop:`, error.message)
      s.unusable.add(id)
      return null
    }
  }
}

const bytesOf = ({ sweep }: Held) => sweep?.raw.byteLength ?? 0
/** A name for one tilt of a scan. An airport radar has a near and a far one at the lowest angle. */
const tiltOf = (elevationDeg: number, far: boolean) => `${elevationDeg.toFixed(2)}|${far}`
const nameOf = (id: string, product: FromScan, elevationDeg: number, far: boolean) => (isWholeScan(product) ? `${id}|${product}` : `${id}|${product}|${tiltOf(elevationDeg, far)}`)
/** That scan has no such picture, and never will. */
const NONE: FrameAnswer = { picture: null, final: true }
const answerOf = (found: Found | null) => (!found ? { picture: null } : 'none' in found.answer ? { picture: null, none: found.answer.none } : { picture: found.answer.picture })
