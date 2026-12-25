import { parseTracks, type Movement } from '../../core/level3/storms'
import { listKeys, request, type FeedOptions, type ListOptions } from './bucket'
import { UnreadableError, blameFile, unlessUnusable } from './unreadable'

const BUCKET = 'https://unidata-nexrad-level3.s3.amazonaws.com/'
const TIMEOUT_MS = 20_000
const MAX_BYTES = 5_000_000
const HOUR_MS = 3_600_000
const KEY = /^[A-Z]{3}_[A-Z0-9]{3}_\d{4}(_\d{2}){5}$/

/** The newest file of one product from this hour or the last, or null. `site` has four letters. */
export async function latestProduct(site: string, code: string, nowMs: number, options: ListOptions = {}): Promise<string | null> {
  if (!/^[A-Z]{4}$/.test(site)) throw new Error(`Invalid radar site: ${JSON.stringify(site)}`)
  for (const back of [0, 1]) {
    const hour = new Date(nowMs - back * HOUR_MS).toISOString().slice(0, 13).replace(/[-T]/g, '_')
    const keys = await listKeys(BUCKET, `${site.slice(1)}_${code}_${hour}`, options)
    const newest = keys.filter((key) => KEY.test(key)).sort().at(-1)
    if (newest) return newest
  }
  return null
}

/** Files of one product with a time in this range, oldest first. */
export async function listBetween(site: string, code: string, fromMs: number, toMs: number, options: ListOptions): Promise<string[]> {
  const prefixes: string[] = []
  for (let hour = Math.floor(fromMs / HOUR_MS); hour * HOUR_MS <= toMs; hour++) {
    prefixes.push(`${site.slice(1)}_${code}_${new Date(hour * HOUR_MS).toISOString().slice(0, 13).replace(/[-T]/g, '_')}`)
  }
  const pages = await Promise.all(prefixes.map((prefix) => listKeys(BUCKET, prefix, options)))
  return pages.flat().filter((key) => {
    const timeMs = KEY.test(key) ? productTimeMs(key) : NaN
    return timeMs >= fromMs && timeMs <= toMs
  }).sort()
}

/** How each storm moved, from the newest usable file of storm tracks in a span of time. Null when there is none. */
export async function fetchMovements(site: string, fromMs: number, toMs: number, options: ListOptions = {}): Promise<{ timeMs: number; movements: (Movement | null)[]; ids: string[] } | null> {
  if (!/^[A-Z]{4}$/.test(site)) throw new Error(`Invalid radar site: ${JSON.stringify(site)}`)
  for (const key of (await listBetween(site, 'NST', fromMs, toMs, options)).reverse()) {
    const tracks = await unlessUnusable(key, async () => {
      const file = await fetchProduct(key, options)
      try {
        return parseTracks(file)
      } catch (error) {
        return blameFile(error)
      }
    })
    if (tracks) return { timeMs: productTimeMs(key), movements: tracks.rows.map((storm) => storm.movement), ids: tracks.rows.map((storm) => storm.id) }
  }
  return null
}

export async function fetchProduct(key: string, options: FeedOptions = {}): Promise<Uint8Array> {
  if (!KEY.test(key)) throw new Error(`Invalid product key: ${JSON.stringify(key)}`)
  return request(new URL(key, BUCKET), TIMEOUT_MS, options, async (response) => {
    const expected = Number(response.headers.get('content-length') ?? NaN)
    if (!(expected > 0 && expected <= MAX_BYTES)) {
      await response.body?.cancel()
      if (expected === 0) throw new UnreadableError('Product file is empty')
      throw new Error('Product download does not give a usable length')
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length !== expected) throw new Error(`Product download stopped early: ${bytes.length} of ${expected} bytes`)
    return bytes
  })
}

/** When the scan of this file began. */
export function productTimeMs(key: string): number {
  const [year, month, day, hour, minute, second] = key.split('_').slice(2).map(Number)
  return Date.UTC(year!, month! - 1, day, hour, minute, second)
}

/** The file of another product from the same scan. */
export const sameScan = (key: string, code: string): string => `${key.slice(0, 4)}${code}${key.slice(7)}`
