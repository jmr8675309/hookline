import { decodeDigital, type DigitalProduct } from '../../core/level3/digital'
import type { MomentSweep, Official } from '../../core/types'
import { DecoderStoppedError } from '../decode-pool'
import type { ListOptions } from './bucket'
import { fetchProduct, listBetween, productTimeMs } from './level3'
import { blameFile, unlessUnusable } from './unreadable'

export interface OfficialRequest {
  /** Four letters. */
  site: string
  /** When the Level 2 scan began. */
  scanMs: number
  product: Official | 'CLEAN'
  /** The tilt, for the products that come per tilt. */
  elevationDeg: number
}
export interface OfficialSweep {
  sweep: MomentSweep
  key: string
}

export interface OfficialOptions extends ListOptions {
  /** The answer to the same question from before. Its file is not loaded again. */
  held?: OfficialSweep | undefined
  /** Reads a file, for example on another thread. */
  decode?: (file: Uint8Array, signal?: AbortSignal) => Promise<DigitalProduct>
}

const MAX_AGE_MS = 20 * 60_000
/** Longer than any scan (up to 13 minutes), so that all its repeats are found. */
const LONGEST_SCAN_MS = 15 * 60_000
/** File names have whole seconds. Otherwise they match the Level 2 scan exactly. */
const SLACK_MS = 2000

const WHOLE_SCAN: Partial<Record<OfficialRequest['product'], string>> = {
  CLASS: 'HHC', TOPS: 'EET', VIL: 'DVL', RATE: 'DPR', RAIN1: 'DAA', RAINT: 'DTA',
}
/** The last letter of file codes such as `N0K`. The middle letter gives the tilt. */
const PER_TILT: Partial<Record<OfficialRequest['product'], string>> = { KDP: 'K', CLASS: 'H', CLEAN: 'G' }
/** Angles that the radars are told to scan, as seen in their scan plans, and the letter each one gets. */
const TILTS: readonly [deg: number, letter: string][] = [
  [-0.176, 'X'], [0, 'Y'], [0.176, 'Y'], [0.308, 'Z'], [0.396, 'Z'], [0.483, '0'],
  [0.879, 'A'], [1.274, '1'], [1.802, 'B'], [2.417, '2'], [3.076, '3'],
]
const SAME_TILT_DEG = 0.3

/**
 * The radar's own product for a Level 2 scan, or from the scan before while it is
 * not there yet. Null when there is none. A file is named after the start of its
 * scan. A low tilt that the radar repeats within the scan is named after the start
 * of that repeat, and then the newest repeat is taken. A file that is empty or
 * cannot be read is left out.
 */
export async function fetchOfficial(request: OfficialRequest, options: OfficialOptions = {}): Promise<OfficialSweep | null> {
  const { site, product, elevationDeg } = request
  if (!/^[A-Z]{4}$/.test(site)) throw new Error(`Invalid radar site: ${JSON.stringify(site)}`)
  // Airport radars start with T and make none of these. San Juan (TJUA) is an ordinary radar.
  if (site.startsWith('T') && site !== 'TJUA') return null
  const lastMs = request.scanMs + SLACK_MS
  const list = (code: string, fromMs: number, toMs: number) => listBetween(site, code, fromMs, toMs, options)
  const { held, decode = async (file) => decodeDigital(file) } = options
  const read = (key: string) => unlessUnusable(key, async () => {
    const file = await fetchProduct(key, options)
    return decode(file, options.signal).catch((error: unknown) => {
      if (error instanceof DecoderStoppedError || options.signal?.aborted) throw error
      return blameFile(error)
    })
  })

  const whole = WHOLE_SCAN[product]
  if (whole !== undefined) {
    for (const key of (await list(whole, request.scanMs - MAX_AGE_MS, lastMs)).reverse()) {
      if (held?.key === key) return held
      const file = await read(key)
      if (file) return { key, sweep: file.sweep }
    }
  }

  const letter = letterOf(elevationDeg)
  const kind = PER_TILT[product]
  if (kind === undefined || letter === null) return null
  const untilMs = request.scanMs + LONGEST_SCAN_MS
  const [keys, scans] = await Promise.all([
    list(`N${letter}${kind}`, request.scanMs - MAX_AGE_MS, untilMs),
    // Made once per scan, so its names show where the next scan starts.
    list('HHC', lastMs + 1, untilMs),
  ])
  const nextMs = scans[0] === undefined ? Infinity : productTimeMs(scans[0])
  for (const key of keys.reverse()) {
    const timeMs = productTimeMs(key)
    if (timeMs >= nextMs) continue
    if (held?.key === key) return held
    const file = await read(key)
    if (!file) continue
    const { sweep, repeat, endS } = file
    // The next scan may still be running. A repeat says how long after the start of its own scan it ended.
    if (timeMs <= lastMs || (repeat && timeMs - endS * 1000 <= lastMs)) return { key, sweep }
  }
  return null
}

/** Whether the radars make their per-tilt files for this angle. */
export const isLowTilt = (elevationDeg: number): boolean => letterOf(elevationDeg) !== null

function letterOf(elevationDeg: number): string | null {
  const off = (deg: number) => Math.abs(deg - elevationDeg)
  const [deg, letter] = TILTS.reduce((best, tilt) => (off(tilt[0]) < off(best[0]) ? tilt : best))
  return off(deg) <= SAME_TILT_DEG ? letter : null
}
