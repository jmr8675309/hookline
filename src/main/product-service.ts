import { isAirport } from '../core/products/available'
import { infoOf } from '../core/products/catalog'
import { isMade, isWholeScan, lacking, recipeFor, tiltFor, type FromScan, type Made, type Recipe, type ScanParts } from '../core/products/make'
import type { Asked, GridProduct, MomentSweep, Official, Tilt } from '../core/types'
import type { Answer, Picture, Site } from '../shared/api'
import { DecoderStoppedError } from './decode-pool'
import { productTimeMs } from './feeds/level3'
import { regionAt, type GridFile, type GridRequest } from './feeds/mrms'
import { isLowTilt, type OfficialRequest, type OfficialSweep } from './feeds/official'
import { limiter } from './limiter'
import { SizedCache } from './sized-cache'

const MINUTE = 60_000
/** How far a radar sees rain. */
const RADIUS_KM = 460
/** The radar's own files come some seconds to minutes after its scan. The page asks at least every 30 seconds. */
const OFFICIAL_AGAIN_MS = 20_000
/** By then every file of a scan has come, or never will. */
const OFFICIAL_SETTLED_MS = 30 * MINUTE
/** New national maps come every 2 minutes, about 2 minutes after the time they are for. */
const GRID_AGAIN_MS = MINUTE
const GRID_SETTLED_MS = 5 * MINUTE
/** A national map fits best with a scan that began this long before it. Measured on storms of 2024, by moving one over the other. */
const GRID_LAG_MS = 5 * MINUTE
/** File names have whole seconds. */
const SLACK_MS = 2000
const CACHE_BYTES = 300_000_000
/** A loop asks for many past pictures at once. These must not hold up the scan on screen. */
const PAST_AT_ONCE = 4

/** A scan on screen. Another object, with another id, whenever anything in it changes. */
export interface HeldScan extends ScanParts {
  id: string
  site: string
  startMs: number
  antennaM?: number
}

export interface ProductDeps {
  make(recipe: Recipe, signal: AbortSignal): Promise<MomentSweep>
  official(request: OfficialRequest, held: OfficialSweep | undefined, signal: AbortSignal): Promise<OfficialSweep | null>
  grid(request: Omit<GridRequest, 'nowMs'>, held: GridFile | undefined, signal: AbortSignal): Promise<GridFile | null>
  siteOf(id: string): Promise<Site>
  /** The feed's time. */
  nowMs(): number
}

/** `final`: no better answer will come, so there is no need to ask again. */
export interface Found { answer: Answer; final: boolean }

interface Loaded<F> {
  answer: Answer
  file: F | null
  /** How long before asking the feed again. */
  keepMs: number
}
type Recent = Loaded<OfficialSweep | GridFile> & { atMs: number }

const EMPTY: Partial<Record<Official, string>> = { RAIN1: 'No rain has fallen in the last hour.', RAINT: 'No rain has fallen lately.' }

export const isOfficial = (product: Asked): product is Official => infoOf(product).by === 'radar'
export const isGrid = (product: Asked): product is GridProduct => infoOf(product).by === 'mrms'
export const bytesOf = (picture: Picture): number => ('grid' in picture ? picture.grid : picture.sweep).raw.byteLength

/** Finds or works out any product. Everything is asked for once, also when two ask at the same time. */
export class ProductService {
  private abort = new AbortController()
  /** What was worked out of a scan. Goes when the scan goes. */
  private readonly made = new WeakMap<HeldScan, Map<string, Promise<Answer>>>()
  private readonly recent = new SizedCache<Recent>(CACHE_BYTES, ({ answer }) => ('none' in answer ? 0 : bytesOf(answer.picture)))
  private readonly working = new Map<string, Promise<Found>>()
  private readonly past = limiter(PAST_AT_ONCE)

  constructor(private readonly deps: ProductDeps) {}

  /** Another site was chosen, or the window was closed. */
  stop(): void {
    this.abort.abort()
    this.abort = new AbortController()
    this.recent.clear()
    this.working.clear()
  }

  /** One product for the scan on screen. Rejects when trying again may help. */
  async get(scan: HeldScan, tilt: Tilt, product: Asked): Promise<Answer> {
    return (await this.find(scan, tilt, product)).answer
  }

  private async find(scan: HeldScan, tilt: Tilt, product: Asked): Promise<Found> {
    if (isGrid(product)) return this.grid(scan.site, product)
    if (!isOfficial(product)) return { answer: await this.fromScan(scan, tilt, product), final: true }
    const { answer, final } = await this.official(scan.site, scan.startMs, product, tilt.elevationDeg)
    return { answer: 'none' in answer || !('sweep' in answer.picture) ? answer : { picture: placed(scan, answer.picture.sweep) }, final }
  }

  /** The same at an angle instead of a tilt. Null when no tilt is close. */
  async near(scan: HeldScan, product: Asked, elevationDeg: number, far: boolean): Promise<Found | null> {
    const tilt = isGrid(product) || isOfficial(product) ? { elevationDeg, byMoment: {} } : tiltFor(product, scan.tilts, elevationDeg, far)
    return tilt && this.find(scan, tilt, product)
  }

  /** The radar's own product for a scan, or the one before while it has not come yet. */
  async official(site: string, scanMs: number, product: Official, elevationDeg: number, isPast = false): Promise<Found> {
    if (isAirport(site)) return { answer: { none: 'This radar does not make this product.' }, final: true }
    const perTilt = infoOf(product).per === 'tilt'
    if (perTilt && !isLowTilt(elevationDeg)) return { answer: { none: 'The radar makes this for its lowest angles only.' }, final: true }
    // Without a file for the whole scan, the kind of precipitation comes from one tilt.
    const place = perTilt || product === 'CLASS' ? elevationDeg.toFixed(2) : ''
    return this.shared<OfficialSweep>(`${site}|${scanMs}|${product}|${place}`, isPast, async (held, signal) => {
      const file = await this.deps.official({ site, scanMs, product, elevationDeg }, held, signal)
      // A low tilt is repeated within the scan, so a newer file of it can still come.
      const isLast = this.deps.nowMs() - scanMs > OFFICIAL_SETTLED_MS || (!perTilt && file !== null && Math.abs(productTimeMs(file.key) - scanMs) <= SLACK_MS)
      const answer: Answer = !file ? { none: 'The radar sent no such picture in the 20 minutes before this scan.' }
        : file.sweep.azimuthsDeg.length === 0 ? { none: EMPTY[product] ?? 'The radar reports nothing here right now.' }
        : { picture: { sweep: file.sweep } }
      return { answer, file, keepMs: isLast ? Infinity : OFFICIAL_AGAIN_MS }
    })
  }

  /** The newest national map around a radar, or the one that fits a scan that began at `scanMs`. */
  async grid(site: string, product: GridProduct, scanMs?: number): Promise<Found> {
    const { lat, lon } = await this.deps.siteOf(site)
    const region = regionAt(lat, lon, RADIUS_KM)
    if (region === null) return { answer: { none: 'The national map does not reach this radar.' }, final: true }
    if (region === 'ALASKA' && product === 'ROTATION') return { answer: { none: 'There is no rotation map for Alaska.' }, final: true }
    const atMs = scanMs === undefined ? Infinity : scanMs + GRID_LAG_MS
    const isPast = atMs < this.deps.nowMs()
    return this.shared<GridFile>(`${site}|${product}|${isPast ? scanMs : 'now'}`, isPast, async (held, signal) => {
      const file = await this.deps.grid({ product, lat, lon, radiusKm: RADIUS_KM, ...(isPast ? { atMs } : {}) }, held, signal)
      const answer: Answer = file ? { picture: { grid: file.grid } } : { none: `No map came in the 20 minutes before ${isPast ? 'this scan' : 'now'}.` }
      return { answer, file, keepMs: isPast && this.deps.nowMs() - atMs > GRID_SETTLED_MS ? Infinity : GRID_AGAIN_MS }
    })
  }

  private async shared<F extends OfficialSweep | GridFile>(name: string, isPast: boolean, load: (held: F | undefined, signal: AbortSignal) => Promise<Loaded<F>>): Promise<Found> {
    const old = this.recent.get(name)
    const age = old ? this.deps.nowMs() - old.atMs : -1 // Below 0 when the clock was set right since.
    if (old && age >= 0 && age < old.keepMs) return foundIn(old)
    const running = this.working.get(name)
    if (running) return running
    const { signal } = this.abort
    const run = () => {
      signal.throwIfAborted()
      return load((old?.file ?? undefined) as F | undefined, signal)
    }
    const work = (isPast ? this.past(run) : run()).then((loaded) => {
      if (!signal.aborted) this.recent.set(name, { ...loaded, atMs: this.deps.nowMs() })
      return foundIn(loaded)
    }).finally(() => {
      if (this.working.get(name) === work) this.working.delete(name)
    })
    this.working.set(name, work)
    return work
  }

  private async fromScan(scan: HeldScan, tilt: Tilt, product: FromScan): Promise<Answer> {
    const why = lacking(product, scan.tilts, tilt)
    if (why !== null) return { none: why }
    if (!isMade(product)) return { picture: placed(scan, tilt.byMoment[product]!) }
    const held = this.made.get(scan) ?? new Map<string, Promise<Answer>>()
    this.made.set(scan, held)
    const name = isWholeScan(product) ? product : `${product}|${scan.tilts.indexOf(tilt)}`
    let answer = held.get(name)
    if (!answer) {
      answer = this.work(scan, tilt, product)
      held.set(name, answer)
      answer.catch(() => held.delete(name))
    }
    return answer
  }

  private async work(scan: HeldScan, tilt: Tilt, product: Made): Promise<Answer> {
    const { signal } = this.abort
    let clean: MomentSweep | null = null
    if (product === 'SHEAR' || product === 'DEBRIS') {
      const answer = await this.fromScan(scan, tilt, 'CLEAN')
      if ('none' in answer) return answer
      clean = (answer.picture as { sweep: MomentSweep }).sweep
    }
    const needsHeight = product === 'DEBRIS' || product === 'CREF'
    const antennaM = scan.antennaM ?? (needsHeight ? (await this.deps.siteOf(scan.site)).elevM : 0)
    try {
      return { picture: placed(scan, await this.deps.make(recipeFor(product, scan, tilt, antennaM / 1000, clean), signal)) }
    } catch (error) {
      if (signal.aborted || error instanceof DecoderStoppedError) throw error
      console.warn(`${product} of ${scan.id}:`, error)
      return { none: 'This could not be worked out from this scan.' }
    }
  }
}

const foundIn = ({ answer, keepMs }: Loaded<unknown>): Found => ({ answer, final: keepMs === Infinity })
const placed = ({ antennaM }: HeldScan, sweep: MomentSweep): Picture => ({ sweep, ...(antennaM === undefined ? {} : { antennaM }) })
