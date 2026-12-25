import type { Worker } from 'node:worker_threads'
import { createInflate, gunzipSync } from 'node:zlib'
import { createCutter, readGrib2, windowAround } from '../../core/grib2'
import type { Grid, GridProduct } from '../../core/types'
import { listKeys, request, type ListOptions } from './bucket'
import { UnreadableError, blameFile, errorOf, isUnusable, unlessUnusable, type Failure } from './unreadable'

const BUCKET = 'https://noaa-mrms-pds.s3.amazonaws.com/'
const FILE_TIMEOUT_MS = 30_000
/** Real files are up to about 1 MB, and hardly larger once unzipped. */
const MAX_BYTES = 20_000_000
const MAX_UNZIPPED_BYTES = 60_000_000
const HOUR_MS = 3_600_000
const MAX_AGE_MS = 20 * 60_000
const TARGET_STEP_DEG = 0.01
/** Big enough that the pieces are few, small enough that the whole image never piles up. */
const PIECE_BYTES = 256 * 1024
/** The largest grid takes well under a second, so a job this slow is stuck. */
const LIMIT_MS = 30_000

/** Folder, and the number inside the file that says what it holds (NSSL table for MRMS 12.2, discipline 209, category 3). */
const SOURCES: Record<GridProduct, { folder: string; parameter: number }> = {
  MESH: { folder: 'MESH_00.50', parameter: 28 },
  MESHMAX: { folder: 'MESH_Max_60min_00.50', parameter: 30 },
  ROTATION: { folder: 'RotationTrack60min_00.50', parameter: 3 },
}

/**
 * What the hail files hold where no radar looks. -1 is where one looked and found nothing. The rotation files
 * have no such mark. Source: NSSL, "Operational MRMS GRIB2 Tables", MRMS version 12.2, columns "Missing" and
 * "No Coverage" (nssl.noaa.gov/projects/mrms/operational/tables.php).
 */
const UNCOVERED: Partial<Record<GridProduct, number>> = { MESH: -3, MESHMAX: -3 }

export type Region = 'CONUS' | 'ALASKA' | 'HAWAII' | 'CARIB' | 'GUAM'
/** Outer edges in degrees, as in the files. The files give Alaska as 184 to 234 east. */
const REGIONS: Record<Region, { south: number; north: number; west: number; east: number }> = {
  CONUS: { south: 20, north: 55, west: -130, east: -60 },
  ALASKA: { south: 50, north: 72, west: -176, east: -126 },
  HAWAII: { south: 15, north: 26, west: -164, east: -151 },
  CARIB: { south: 10, north: 25, west: -90, east: -60 },
  GUAM: { south: 9, north: 18, west: 140, east: 150 },
}

export interface GridRequest {
  product: GridProduct
  lat: number
  lon: number
  radiusKm: number
  nowMs: number
  /** Asks for the newest grid at or before this time. Now when left out. */
  atMs?: number
}

export interface GridJob {
  product: GridProduct
  lat: number
  lon: number
  radiusKm: number
  /** As downloaded, still zipped. */
  file: Uint8Array
}

/** Rejects with an UnreadableError when the file is no good. */
export type Unpack = (job: GridJob, signal?: AbortSignal) => Promise<Grid | null>
export interface GridFile {
  grid: Grid
  key: string
}
export interface GridOptions extends ListOptions {
  unpack?: Unpack
  /** The answer to the same question from before. Its file is not loaded again. */
  held?: GridFile | undefined
}

/** The newest usable grid around a point, or null when there is none from the 20 minutes before, or none for that place. */
export async function fetchGrid(
  { product, lat, lon, radiusKm, nowMs, atMs = nowMs }: GridRequest, options: GridOptions = {}
): Promise<GridFile | null> {
  if (!(Math.abs(lat) < 90 && Number.isFinite(lon) && radiusKm > 0 && radiusKm < 2000)) throw new Error('Invalid place for a grid')
  const region = regionAt(lat, lon, radiusKm)
  if (!region || (region === 'ALASKA' && product === 'ROTATION')) return null
  const unpack: Unpack = options.unpack ?? ((job, signal) => unpackGrid(job, signal).catch((error: unknown) => { if (signal?.aborted) throw error; return blameFile(error) }))
  for (;;) {
    const key = await newestKey(region, SOURCES[product].folder, atMs, options)
    if (key === null) return null
    if (options.held?.key === key) return options.held
    const found = await unlessUnusable(key, async () => ({ grid: await unpack({ product, lat, lon, radiusKm, file: await download(key, options) }, options.signal) }))
    if (found) return found.grid && { grid: found.grid, key }
    // It is of no use and will not be found again. The one before it is next.
  }
}

/** The region whose grid reaches the point. Where two do, the one with the most room around it. */
export function regionAt(lat: number, lon: number, radiusKm: number): Region | null {
  let best: Region | null = null
  let most = -Infinity
  for (const [region, { south, north, west, east }] of Object.entries(REGIONS) as [Region, (typeof REGIONS)[Region]][]) {
    const box = { west, north, stepDeg: TARGET_STEP_DEG, cols: Math.round((east - west) / TARGET_STEP_DEG), rows: Math.round((north - south) / TARGET_STEP_DEG) }
    if (!windowAround(box, lat, lon, radiusKm, TARGET_STEP_DEG)) continue
    const room = Math.min(lat - south, north - lat, lon - west, east - lon)
    if (room > most) [best, most] = [region, room]
  }
  return best
}

async function newestKey(region: Region, folder: string, atMs: number, options: ListOptions): Promise<string | null> {
  const oldestMs = atMs - MAX_AGE_MS
  for (const hourMs of [atMs, atMs - HOUR_MS]) {
    if (Math.floor(hourMs / HOUR_MS) < Math.floor(oldestMs / HOUR_MS)) break // That whole hour is too old.
    const hour = new Date(hourMs).toISOString().slice(0, 13).replaceAll('-', '').replace('T', '-')
    const prefix = `${region}/${folder}/${hour.slice(0, 8)}/MRMS_${folder}_${hour}`
    let newest: string | null = null
    for (const key of await listKeys(BUCKET, prefix, options)) {
      const timeMs = key.startsWith(prefix) ? keyTimeMs(key) : NaN
      if (timeMs >= oldestMs && timeMs <= atMs && !isUnusable(key) && (newest === null || key > newest)) newest = key
    }
    if (newest !== null) return newest
  }
  return null
}

function keyTimeMs(key: string): number {
  const t = /_(\d{4})(\d{2})(\d{2})-(\d{2})([0-5]\d)([0-5]\d)\.grib2\.gz$/.exec(key)?.slice(1).map(Number)
  return t ? Date.UTC(t[0]!, t[1]! - 1, t[2], t[3], t[4], t[5]) : NaN
}

function download(key: string, options: ListOptions): Promise<Uint8Array> {
  return request(new URL(key, BUCKET), FILE_TIMEOUT_MS, options, async (response) => {
    const expected = Number(response.headers.get('content-length') ?? NaN)
    if (!(expected > 0 && expected <= MAX_BYTES)) {
      await response.body?.cancel()
      if (expected === 0) throw new UnreadableError('Grid file is empty')
      throw new Error('Grid download does not give a usable length')
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.length !== expected) throw new Error(`Grid download stopped early: ${bytes.length} of ${expected} bytes`)
    return bytes
  })
}

/** Unzips a file and cuts out the part around a point. Null when the file has nothing to say there. */
export async function unpackGrid({ product, lat, lon, radiusKm, file }: GridJob, signal?: AbortSignal): Promise<Grid | null> {
  const field = readGrib2(gunzipSync(file, { maxOutputLength: MAX_UNZIPPED_BYTES }))
  const { discipline, category, parameter, bits, reference } = field
  if (discipline !== 209 || category !== 3 || parameter !== SOURCES[product].parameter) {
    throw new Error(`Grid file holds product ${discipline}/${category}/${parameter}, not ${product}`)
  }
  // Old rotation files for the islands (seen from 2020 to 2023) were rounded away to one odd number. That is no data, not "no rotation".
  if (bits === 0 && !Number.isInteger(reference)) return null
  const window = windowAround(field, lat, lon, radiusKm, TARGET_STEP_DEG)
  if (!window) return null
  const cutter = createCutter(field, window, UNCOVERED[product])
  if (!cutter.done()) {
    const inflate = createInflate({ chunkSize: PIECE_BYTES })
    for (const piece of field.pieces) inflate.write(piece)
    inflate.end()
    // Leaving the loop early also stops the inflating.
    for await (const bytes of inflate as AsyncIterable<Uint8Array>) {
      signal?.throwIfAborted()
      cutter.push(bytes)
      if (cutter.done()) break
    }
  }
  return { product, ...cutter.finish() }
}

/** Unpacks each file in a worker of its own (grid-worker.ts), which gives its memory back when it is done. */
export function inWorker(create: () => Worker, limitMs = LIMIT_MS): Unpack {
  return (job, signal) => new Promise((resolve, reject) => {
    signal?.throwIfAborted()
    const worker = create()
    const end = (settle: () => void) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
      worker.removeAllListeners('exit')
      void worker.terminate()
      settle()
    }
    const fail = (reason: unknown) => end(() => reject(reason))
    const cancel = () => fail(signal!.reason)
    const timer = setTimeout(() => fail(new Error('Unpacking the grid took too long')), limitMs)
    signal?.addEventListener('abort', cancel)
    worker.on('message', (message: { value: Grid | null } | Failure) => {
      if ('error' in message) fail(errorOf(message))
      else end(() => resolve(message.value))
    })
    worker.on('error', fail)
    worker.on('exit', () => fail(new Error('Unpacking the grid stopped')))
    worker.postMessage({ job })
  })
}
