import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, open, readFile, readdir, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { HttpError, listKeys, request, type FeedOptions, type ListOptions } from './bucket'

const BUCKET = 'https://unidata-nexrad-level2.s3.amazonaws.com/'

const SITE = /^[A-Z]{4}$/
/** 2026/12/24/KTLX/KTLX20261224_195022_V06. The `_MDM` companions do not match. */
const SCAN_KEY = /^(\d{4})\/(\d{2})\/(\d{2})\/([A-Z]{4})\/(\4\1\2\3_\d{6}_V\d{2})$/

const DAY_MS = 86_400_000
const SCAN_TIMEOUT_MS = 60_000
/**
 * Room for a loop of 20 scans in the heaviest rain. A scan takes about 2 MB in clear air and 10 to
 * 22 MB in widespread rain: in the bucket's listing for 24 December 2026, the scans of KTLX had a
 * mean of 1.9 MB, and those of KMHX a mean of 16.3 MB and a largest of 21.5 MB. A loop that needs
 * more room than this keeps its newest scans.
 */
export const MAX_CACHE_BYTES = 500_000_000
/** A saved scan is only of use while a loop can still reach it, which is a few hours. Two days leaves room for a radar that was down. */
export const MAX_CACHE_AGE_MS = 2 * DAY_MS
/** One connection to the bucket can be slow, so large scans arrive in pieces. */
const FIRST_PIECE_BYTES = 512 * 1024
const CONNECTIONS = 6
/** Far above any real scan, so a bad size cannot ask for endless memory. */
const MAX_SCAN_BYTES = 200_000_000

/** The file arrived, but it is not a scan. Asking for it again will not help. */
export class BadScanError extends Error {
  override name = 'BadScanError'
}

export interface LatestKeyOptions extends ListOptions {
  /** Look only at scans older than this key. */
  before?: string
  /** How many days to look through, newest first. Two when left out. */
  days?: number
}

export interface FetchScanOptions extends FeedOptions {
  /** Where to keep downloaded scans. Nothing is cached when this is left out. */
  cacheDir?: string
  /** How much the folder may hold. For a newer scan, the scans that the radar made longest ago give way. */
  maxCacheBytes?: number
  /** Scans saved longer ago than this are removed when another one is saved or the folder is tidied. Two days when left out. */
  maxCacheAgeMs?: number
  /** Stamps cached scans, which decides when they are too old to keep. */
  clock?: () => number
  /** Called when the cache fails. The scan itself is still returned. */
  onCacheProblem?: (message: string) => void
}

/** The newest scan of today (UTC), else of yesterday, and so on for `days` days, else null. */
export async function latestKey(
  site: string,
  now: Date | number,
  options: LatestKeyOptions = {}
): Promise<string | null> {
  if (!SITE.test(site)) throw new Error(`Invalid radar site: ${JSON.stringify(site)}`)
  const nowMs = Number(now)
  const { before, days = 2 } = options
  for (let back = 0; back < days; back++) {
    const day = new Date(nowMs - back * DAY_MS).toISOString().slice(0, 10).replaceAll('-', '/')
    const prefix = `${day}/${site}/`
    if (before !== undefined && prefix > before) continue // All of that day is newer.
    let newest: string | null = null
    // Within one day and site, text order is time order.
    for (const key of await listKeys(BUCKET, prefix, options)) {
      if (before !== undefined && key >= before) continue
      if (key.startsWith(prefix) && SCAN_KEY.test(key) && (newest === null || key > newest)) newest = key
    }
    if (newest !== null) return newest
  }
  return null
}

/** The last `count` scans up to and including `newest`, oldest first, from at most three days. */
export async function keysUpTo(newest: string, count: number, options: FeedOptions = {}): Promise<string[]> {
  const site = SCAN_KEY.exec(newest)?.[4]
  if (!site) throw new Error(`Invalid scan key: ${JSON.stringify(newest)}`)
  let found: string[] = []
  for (let back = 0; back < 3 && found.length < count; back++) {
    const day = new Date(scanTimeMs(newest) - back * DAY_MS).toISOString().slice(0, 10).replaceAll('-', '/')
    const prefix = `${day}/${site}/`
    const keys = await listKeys(BUCKET, prefix, options)
    found = [...keys.filter((key) => key.startsWith(prefix) && SCAN_KEY.test(key) && key <= newest).sort(), ...found]
  }
  return found.slice(-count)
}

/** When a scan started, from its name. */
export function scanTimeMs(key: string): number {
  const time = /(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})_V\d{2}$/.exec(key)
  if (!time) throw new Error(`Invalid scan key: ${JSON.stringify(key)}`)
  const [year, month, day, hour, minute, second] = time.slice(1).map(Number) as [number, number, number, number, number, number]
  return Date.UTC(year, month - 1, day, hour, minute, second)
}

/**
 * The bytes of one scan, from the cache folder when it is there. A downloaded scan is handed
 * over at once and saved afterwards, so that nothing waits for the disk. The bytes must not
 * be changed by whoever gets them. A save that fails is only reported.
 */
export async function fetchScan(key: string, options: FetchScanOptions = {}): Promise<Uint8Array> {
  if (!SCAN_KEY.test(key)) throw new Error(`Invalid scan key: ${JSON.stringify(key)}`)
  options.signal?.throwIfAborted()
  const { cacheDir } = options
  if (cacheDir !== undefined) {
    const cached = await readCached(resolve(cacheDir), key)
    options.signal?.throwIfAborted()
    if (cached) return cached
  }
  const scan = await download(new URL(key, BUCKET), options)
  if (cacheDir !== undefined) void saveToCache(resolve(cacheDir), key, scan, options)
  return scan
}

/** Done when every scan handed over so far has been saved to this folder, or could not be. Never rejects. */
export function cacheSaved(cacheDir: string): Promise<void> {
  return saveQueues.get(resolve(cacheDir)) ?? Promise.resolve()
}

// --- Requests ---

/** The first piece tells us the size. The rest then arrives over several connections. */
async function download(url: URL, options: FeedOptions): Promise<Uint8Array> {
  type First = { whole: Uint8Array } | { total: number; etag: string | null; bytes: Uint8Array }
  const first = await request<First>(url, SCAN_TIMEOUT_MS, options, async (response) => {
    if (response.status !== 206) return { whole: await readScanBody(response) }
    const total = Number(/\/(\d+)$/.exec(response.headers.get('content-range') ?? '')?.[1])
    if (!(total > 0 && total <= MAX_SCAN_BYTES)) throw new Error('Scan download has no usable size')
    const etag = response.headers.get('etag')
    return { total, etag, bytes: await readPiece(response, 0, Math.min(FIRST_PIECE_BYTES, total)) }
  }, { Range: `bytes=0-${FIRST_PIECE_BYTES - 1}` }).catch((error: unknown) => {
    // An empty file has no first byte to send.
    throw error instanceof HttpError && error.status === 416 ? new BadScanError('The scan file is empty') : error
  })
  if ('whole' in first) return first.whole
  checkScanStart(first.bytes)

  const scan = new Uint8Array(first.total)
  scan.set(first.bytes)
  const left = first.total - first.bytes.length
  const step = Math.max(1, Math.ceil(left / CONNECTIONS))
  const starts = Array.from({ length: Math.ceil(left / step) }, (_, i) => first.bytes.length + i * step)
  // If one piece fails, stop the others too.
  const failed = new AbortController()
  const signal = options.signal ? AbortSignal.any([options.signal, failed.signal]) : failed.signal
  await Promise.all(
    starts.map(async (start) => {
      const end = Math.min(start + step, first.total)
      const headers: Record<string, string> = { Range: `bytes=${start}-${end - 1}` }
      if (first.etag) headers['If-Match'] = first.etag // Refuses pieces of a changed file.
      try {
        const read = (response: Response) => readPiece(response, start, end, first.total)
        scan.set(await request(url, SCAN_TIMEOUT_MS, { ...options, signal }, read, headers), start)
      } catch (error) {
        failed.abort(error)
        throw error
      }
    })
  )
  return scan
}

async function readPiece(response: Response, start: number, end: number, total?: number): Promise<Uint8Array> {
  const placed = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') ?? '')
  const rightPlace = placed && Number(placed[1]) === start && Number(placed[2]) === end - 1
  if (response.status !== 206 || !rightPlace || (total !== undefined && Number(placed[3]) !== total)) {
    await response.body?.cancel()
    throw new Error('Scan download returned the wrong piece')
  }
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.length !== end - start) throw new Error(`Scan download stopped early: ${bytes.length} of ${end - start} bytes`)
  return bytes
}

function checkScanStart(scan: Uint8Array): void {
  if (String.fromCharCode(...scan.subarray(0, 4)) !== 'AR2V') throw new BadScanError('Downloaded file is not a Level 2 scan')
}

async function readScanBody(response: Response): Promise<Uint8Array> {
  const expected = Number(response.headers.get('content-length') ?? NaN)
  if (expected === 0) throw new BadScanError('The scan file is empty')
  if (!(expected > 0 && expected <= MAX_SCAN_BYTES) || response.headers.has('content-encoding')) {
    await response.body?.cancel()
    throw new Error('Scan download does not give a usable length')
  }
  const scan = new Uint8Array(await response.arrayBuffer())
  if (scan.length !== expected) {
    throw new Error(`Scan download stopped early: ${scan.length} of ${expected} bytes`)
  }
  checkScanStart(scan)
  return scan
}

// --- Cache ---
//
// Each cached file starts with one line saying that this cache wrote it, when,
// and for which key. Only files carrying that line under the matching name are
// ever counted, replaced or deleted, so a stray file in the folder is safe.

const MARKER = 'hookline-level2-cache'
const MARKER_LINE = new RegExp(`^${MARKER} 1 (\\d+) (\\d+) ([0-9a-f]{64}) (\\S+)\n`)
const MARKER_MAX_BYTES = 256
const CACHE_NAME = /^([A-Z]{4}\d{8}_\d{6}_V\d{2}\.scan)(\.[0-9a-f-]{36}\.tmp)?$/
/** Older part-written files were left by a crash, not by a write in progress. */
const ABANDONED_MS = 3_600_000

interface OwnedFile {
  path: string
  savedMs: number
  /** When the radar began the scan. */
  scanMs: number
  bytes: number
  partial: boolean
}

interface Marker {
  savedMs: number
  scanBytes: number
  sha256: string
  key: string
  /** Where the scan starts in the file. */
  end: number
}

const cacheName = (key: string) => `${key.slice(key.lastIndexOf('/') + 1)}.scan`
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

function parseMarker(start: Buffer): Marker | null {
  const match = MARKER_LINE.exec(start.toString('latin1', 0, MARKER_MAX_BYTES))
  if (!match) return null
  const [line, savedMs, scanBytes, hash, key] = match as unknown as [string, string, string, string, string]
  return { savedMs: Number(savedMs), scanBytes: Number(scanBytes), sha256: hash, key, end: line.length }
}

/** The cached scan, or null if it is absent or damaged. */
async function readCached(dir: string, key: string): Promise<Uint8Array | null> {
  let file: Buffer
  try {
    file = await readFile(join(dir, cacheName(key)))
  } catch {
    return null // Not cached or not readable: download it.
  }
  const marker = parseMarker(file)
  if (!marker || marker.key !== key) return null
  // A copy, because small Buffers share memory that must not leave this module.
  const scan = new Uint8Array(file.subarray(marker.end))
  return scan.length === marker.scanBytes && sha256(scan) === marker.sha256 ? scan : null
}

/** Saves to the same folder run one at a time, so the size limit holds. */
const saveQueues = new Map<string, Promise<void>>()

function saveToCache(dir: string, key: string, scan: Uint8Array, options: FetchScanOptions): Promise<void> {
  const report = options.onCacheProblem ?? ((message: string) => console.warn(message))
  const bytes = scan.length
  const save = (saveQueues.get(dir) ?? Promise.resolve())
    // Whoever asked for the scan goes first: the checksum alone keeps this thread busy for a moment.
    .then(() => new Promise<void>((go) => setImmediate(go)))
    .then(() => {
      // Its memory was given to another thread meanwhile. Saving what is left would keep an empty scan.
      if (scan.length !== bytes) throw new Error('the scan is no longer held')
      return saveNow(dir, key, scan, options, report)
    })
    .catch((error: unknown) => report(`Could not cache ${cacheName(key)}: ${String(error)}`))
  saveQueues.set(dir, save)
  return save
}

async function saveNow(
  dir: string,
  key: string,
  scan: Uint8Array,
  options: FetchScanOptions,
  report: (message: string) => void
): Promise<void> {
  const { clock = Date.now, maxCacheBytes = MAX_CACHE_BYTES } = options
  const savedMs = Math.round(clock())
  const scanBytes = scan.length
  const marker = (hash: string) => Buffer.from(`${MARKER} 1 ${savedMs} ${scanBytes} ${hash} ${key}\n`, 'latin1')
  // The checksum is as long whatever the scan holds. It is worked out only for a scan that will be saved.
  const bytes = marker('0'.repeat(64)).length + scanBytes
  if (bytes > maxCacheBytes) return

  await mkdir(dir, { recursive: true })
  const path = join(dir, cacheName(key))
  const owned = await listOwned(dir)
  if (!owned.some((file) => file.path === path) && (await exists(path))) {
    report(`Not caching ${cacheName(key)}: a file this app did not create has that name`)
    return
  }

  // Make room first, so the folder is never over the limit.
  if (!(await tidy(owned, savedMs, options, report, { path, bytes, scanMs: scanTimeMs(key) }))) return

  // Its memory can also have been given away while room was made.
  if (scan.length !== scanBytes) throw new Error('the scan is no longer held')
  // Write aside and rename, so a crash never leaves a half scan under a real name.
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, Buffer.concat([marker(sha256(scan)), scan]), { flag: 'wx' })
    await rename(temporary, path)
  } catch (error) {
    await unlink(temporary).catch(() => {}) // The first error is the one to report.
    throw error
  }
}

/**
 * Removes what a cache folder should no longer hold: scans saved too long ago, part-written files
 * left by a crash, and whatever is over the limit. With `incoming`, room is made for that scan
 * as well. False means that it does not fit.
 *
 * Room is made by removing the scans that the radar made longest ago, and only ones older than
 * the incoming scan. A loop always ends at the newest scan and is read newest first, so the newest
 * scans are the ones asked for again. Removing what was saved longest ago instead made a loop
 * larger than the limit push out, on every pass, the scans it was about to read.
 */
async function tidy(
  owned: OwnedFile[],
  nowMs: number,
  { maxCacheBytes = MAX_CACHE_BYTES, maxCacheAgeMs = MAX_CACHE_AGE_MS }: FetchScanOptions,
  report: (message: string) => void,
  incoming?: { path: string; bytes: number; scanMs: number }
): Promise<boolean> {
  let total = owned.reduce((sum, file) => sum + file.bytes, 0)
  const over = () => total + (incoming?.bytes ?? 0) - maxCacheBytes
  const remove = async (file: OwnedFile) => {
    try {
      await unlink(file.path)
      total -= file.bytes
    } catch (error) {
      report(`Could not remove a cached scan: ${String(error)}`)
    }
  }
  // A part-written file this old was left by a crash. The incoming scan replaces its own earlier copy.
  const stale = (file: OwnedFile) => nowMs - file.savedMs > (file.partial ? ABANDONED_MS : maxCacheAgeMs) || file.path === incoming?.path
  for (const file of owned.filter(stale)) await remove(file)

  const older = owned
    .filter((file) => !stale(file) && !file.partial && (!incoming || file.scanMs < incoming.scanMs))
    .sort((a, b) => a.scanMs - b.scanMs || a.savedMs - b.savedMs)
  // Nothing is removed for a scan that would still not fit.
  if (incoming && older.reduce((sum, file) => sum + file.bytes, 0) < over()) return false
  for (const file of older) {
    if (over() <= 0) break
    await remove(file)
  }
  return over() <= 0
}

/**
 * Tidies a cache folder as every save does, for when no scan is being saved: when the app starts,
 * and before it says how much it keeps. Scans that are being saved meanwhile go first. Never rejects.
 */
export function trimCache(cacheDir: string, options: FetchScanOptions = {}): Promise<void> {
  const dir = resolve(cacheDir)
  const report = options.onCacheProblem ?? ((message: string) => console.warn(message))
  const trimmed = (saveQueues.get(dir) ?? Promise.resolve())
    .then(async () => void (await tidy(await listOwned(dir).catch(noFolder), Math.round((options.clock ?? Date.now)()), options, report)))
    .catch((error: unknown) => report(`Could not tidy the saved scans: ${String(error)}`))
  saveQueues.set(dir, trimmed)
  return trimmed
}

/** How much a cache holds. */
export interface CacheUse {
  bytes: number
  scans: number
}

/** True when `path` lies inside the folder `parent`, however deep. A folder is not inside itself. */
export function isInside(parent: string, path: string): boolean {
  const from = relative(resolve(parent), resolve(path))
  return from !== '' && from !== '..' && !from.startsWith(`..${sep}`) && !isAbsolute(from)
}

/** What the scans in a cache folder take on disk. Counts only what this cache wrote. Nothing when there is no such folder. */
export async function cacheUse(cacheDir: string): Promise<CacheUse> {
  const owned = await listOwned(resolve(cacheDir)).catch(noFolder)
  return { bytes: owned.reduce((sum, file) => sum + file.bytes, 0), scans: owned.filter((file) => !file.partial).length }
}

/**
 * Removes the scans that this cache wrote to a folder, and nothing else in it. `home` is the
 * folder that the cache must lie in: anything else is refused, also when a link in its place
 * leads somewhere else. Says what was removed. Scans that are being saved meanwhile go first.
 */
export function clearCache(cacheDir: string, home: string): Promise<CacheUse> {
  const dir = resolve(cacheDir)
  if (!isInside(home, dir)) return Promise.reject(new Error('That is not a folder of saved scans'))
  const cleared = (saveQueues.get(dir) ?? Promise.resolve()).then(() => clearNow(dir, home))
  saveQueues.set(dir, cleared.then(() => {}, () => {}))
  return cleared
}

async function clearNow(dir: string, home: string): Promise<CacheUse> {
  const real = await realpath(dir).catch(() => null)
  if (real === null) return { bytes: 0, scans: 0 } // Nothing was ever saved.
  if (!isInside(await realpath(home), real)) throw new Error('That is not a folder of saved scans')
  const removed: CacheUse = { bytes: 0, scans: 0 }
  let failed: unknown
  for (const file of await listOwned(dir).catch(noFolder)) {
    try {
      await unlink(file.path)
      removed.bytes += file.bytes
      if (!file.partial) removed.scans++
    } catch (error) {
      failed ??= error
    }
  }
  if (failed !== undefined && removed.scans === 0) throw failed
  return removed
}

/** A folder that is not there holds nothing. Any other trouble is passed on. */
function noFolder(error: unknown): OwnedFile[] {
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
  throw error
}

async function listOwned(dir: string): Promise<OwnedFile[]> {
  const owned: OwnedFile[] = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const name = CACHE_NAME.exec(entry.name)
    if (!name || !entry.isFile()) continue // isFile is false for links and folders.
    const path = join(dir, entry.name)
    const handle = await open(path, 'r').catch(() => null)
    if (!handle) continue
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(MARKER_MAX_BYTES), 0, MARKER_MAX_BYTES, 0)
      const marker = parseMarker(buffer.subarray(0, bytesRead))
      if (!marker || cacheName(marker.key) !== name[1]) continue
      const { size } = await handle.stat()
      owned.push({ path, savedMs: marker.savedMs, scanMs: scanTimeMs(marker.key), bytes: size, partial: name[2] !== undefined })
    } finally {
      await handle.close()
    }
  }
  return owned
}

const exists = (path: string) =>
  lstat(path).then(
    () => true,
    () => false
  )
