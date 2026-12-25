/** Pictures and lightning from the GOES weather satellites, out of NOAA's public buckets. */
import { scanAngles } from '../../core/fixed-grid'
import { rangeAzimuth } from '../../core/geometry'
import { CHANNELS, type Place } from '../../core/goes-job'
import type { Flash, SatelliteBand, SatelliteImage } from '../../core/satellite'
import type { FlashAnswer } from '../../shared/api'
import { listKeys, type ListOptions } from './bucket'
import { eachOf, inPlace, readRemote, twice, type WithReader } from './ranges'
import { UnreadableError } from './unreadable'

const HOUR_MS = 3_600_000
/** A picture further than this from the asked time is not shown for it. */
const MAX_GAP_MS = 20 * 60_000
/** A VISIBLE picture 460 km around takes 4 MB, the others 0.25 MB. */
const KEEP_BYTES = 100_000_000
/** Three hours of lightning. */
const KEEP_FILES = 540
const MAX_FLASH_SPAN_MS = 3 * HOUR_MS
const CONNECTIONS = 6

/**
 * For choosing before any file is there. What is drawn uses the numbers in the file.
 * Source: GOES-R Product Definition and Users' Guide, Vol. 5, 7035538 Rev. D (2015), table 4.2.8.
 */
const SHAPE = { heightM: 35786023, equatorM: 6378137, poleM: 6356752.31414, sweep: 'x' } as const
const SATELLITES = [{ id: 'G19', bucket: 'https://noaa-goes19.s3.amazonaws.com/', lonDeg: -75 }, { id: 'G18', bucket: 'https://noaa-goes18.s3.amazonaws.com/', lonDeg: -137 }] as const
type Satellite = (typeof SATELLITES)[number]

/** Outer edges in radians, from x_image_bounds and y_image_bounds in the files of December 2026. */
const FULL_DISK = { west: -0.151872, east: 0.151872, south: -0.151872, north: 0.151872 }
const CONUS: Record<Satellite['id'], typeof FULL_DISK> = {
  G19: { west: -0.10136, east: 0.03864, south: 0.04424, north: 0.12824 },
  G18: { west: -0.07, east: 0.07, south: 0.04424, north: 0.12824 },
}
/** Our own choice. Pixels here are drawn out to about six times their length. All of Alaska's radars are inside, Guam is not. */
const MAX_ZENITH_DEG = 80
/**
 * The lightning sensor's view: about 16 degrees across ("Design, calibration, and on-orbit testing of the geostationary
 * lightning mapper", Proc. SPIE 11180, doi 10.1117/12.2536063), and nothing above 55 degrees north (vlab.noaa.gov/web/towr-s/glm).
 */
const GLM = { angleDeg: 8, north: 55 }

/** `C`: the 48 states and around them, every 5 minutes. `F`: the whole side of the earth, every 10. */
export interface Sector { satellite: Satellite; name: 'C' | 'F' }
export interface GoesOptions extends ListOptions { reader?: WithReader }

const kept = new Map<string, SatelliteImage>()
/** Null for a file that cannot be read. */
const keptFlashes = new Map<string, Flash[] | null>()
/** Forgets everything downloaded so far. */
export function forget(): void {
  kept.clear()
  keptFlashes.clear()
}

/** The best sector with a picture of a place. The nearer satellite first, and the sector that comes more often. */
export function sectorAt(lat: number, lon: number): Sector | null {
  const [near, far] = byDistance(lon)
  const choices: Sector[] = [{ satellite: near, name: 'C' }, { satellite: far, name: 'C' }, { satellite: near, name: 'F' }]
  return choices.find(({ satellite, name }) => {
    const look = lookAt(satellite, lat, lon)
    const box = name === 'C' ? CONUS[satellite.id] : FULL_DISK
    return look && look.zenithDeg < MAX_ZENITH_DEG && look.x > box.west && look.x < box.east && look.y > box.south && look.y < box.north
  }) ?? null
}

/** The picture around a place nearest to `atMs`, or the newest. Null when there is none of that place, or none within 20 minutes. */
export async function fetchSatellite(
  { band, lat, lon, radiusKm, nowMs, atMs = nowMs }: { band: SatelliteBand; nowMs: number; atMs?: number } & Place, options: GoesOptions = {}
): Promise<SatelliteImage | null> {
  check({ lat, lon, radiusKm })
  const sector = sectorAt(lat, lon)
  if (!sector) return null
  const { satellite, name } = sector
  const product = `ABI-L2-CMIP${name}`
  // M6 is the pattern in which the cameras normally scan (timeline_id in the files). Pictures in another one are not found.
  const start = `OR_${product}-M6C${String(CHANNELS[band]).padStart(2, '0')}_${satellite.id}_s`
  const files = await list(satellite, product, start, atMs - MAX_GAP_MS, Math.min(nowMs, atMs + MAX_GAP_MS), options)
  const gap = (f: (typeof files)[number]) => Math.abs((f.startMs + f.endMs) / 2 - atMs)
  const best = files.reduce<(typeof files)[number] | null>((b, f) => (gap(f) <= MAX_GAP_MS && (!b || gap(f) <= gap(b)) ? f : b), null)
  if (!best) return null
  const id = [best.key, lat, lon, radiusKm].join(' ')
  const known = kept.get(id)
  if (known) return known
  const url = new URL(best.key, satellite.bucket)
  const image = (await (options.reader ?? inPlace)((ask) => readRemote(url, { kind: 'image', band, lat, lon, radiusKm }, ask, options), options.signal)) as SatelliteImage | null
  if (image) {
    kept.set(id, image)
    let bytes = 0
    for (const [key, { raw }] of [...kept].reverse()) if ((bytes += raw.byteLength) > KEEP_BYTES) kept.delete(key)
  }
  return image
}

/** Good flashes around a place, oldest first, and when the newest file that can be read ends. Null when the lightning sensors do not see the place: that is not the same as none. */
export async function fetchFlashes(
  { lat, lon, radiusKm, fromMs, toMs }: { fromMs: number; toMs: number } & Place, options: GoesOptions = {}
): Promise<FlashAnswer | null> {
  check({ lat, lon, radiusKm })
  if (!(toMs >= fromMs && toMs - fromMs <= MAX_FLASH_SPAN_MS)) throw new Error('Invalid time for lightning')
  const [satellite] = byDistance(lon)
  const look = lookAt(satellite, lat, lon)
  if (!look || look.angleDeg > GLM.angleDeg || lat > GLM.north) return null
  // A file may hold flashes that began up to 5 seconds before it (add_offset in the files).
  const files = (await list(satellite, 'GLM-L2-LCFA', `OR_GLM-L2-LCFA_${satellite.id}_s`, fromMs - 20_000, toMs + 5000, options)).filter((f) => f.endMs >= fromMs)
  const missing = files.filter((f) => !keptFlashes.has(f.key))
  const found = new Map(files.map((f) => [f.key, keptFlashes.get(f.key)]))
  if (missing.length > 0) {
    await (options.reader ?? inPlace)((ask) => eachOf(missing, CONNECTIONS, async ({ key }) => {
      const flashes = await readRemote(new URL(key, satellite.bucket), { kind: 'flashes' }, ask, options).catch((error: unknown) => {
        if (!(error instanceof UnreadableError)) throw error
        // One damaged file must not hide the lightning in the others.
        console.warn(`Lightning file ${key}:`, error.message)
        return null
      }) as Flash[] | null
      found.set(key, flashes)
      keptFlashes.set(key, flashes)
      if (keptFlashes.size > KEEP_FILES) keptFlashes.delete(keptFlashes.keys().next().value!)
    }), options.signal)
  }
  const flashes = [...found.values()].flatMap((some) => some ?? [])
    .filter((f) => f.timeMs >= fromMs && f.timeMs <= toMs && rangeAzimuth({ lat, lon }, f).rangeKm <= radiusKm)
    .sort((a, b) => a.timeMs - b.timeMs)
  // A file that cannot be read says nothing about lightning, so it does not count here.
  return { flashes, newestMs: files.findLast((f) => found.get(f.key))?.endMs ?? null }
}

function check({ lat, lon, radiusKm }: Place): void {
  if (!(Math.abs(lat) < 90 && Number.isFinite(lon) && radiusKm > 0 && radiusKm < 2000)) throw new Error('Invalid place for a satellite')
}

function byDistance(lon: number): [near: Satellite, far: Satellite] {
  const away = (s: Satellite) => Math.abs(((((lon - s.lonDeg) % 360) + 540) % 360) - 180)
  const [east, west] = SATELLITES
  return away(east) <= away(west) ? [east, west] : [west, east]
}

/** How a satellite sees a place: scan angles, angle away from straight down, and how far from overhead it stands there. */
function lookAt({ lonDeg }: Satellite, lat: number, lon: number): { x: number; y: number; angleDeg: number; zenithDeg: number } | null {
  const angles = scanAngles({ ...SHAPE, lonDeg }, { lat, lon })
  if (!angles) return null
  // From sx = rs cos x cos y in the guide named above, section 4.2.8.1.
  const angle = Math.acos(Math.cos(angles.x) * Math.cos(angles.y))
  // The law of sines in the triangle of the earth's center, the satellite and the place, for a round earth.
  const zenith = Math.asin(Math.min(1, ((SHAPE.heightM + SHAPE.equatorM) / SHAPE.equatorM) * Math.sin(angle)))
  return { ...angles, angleDeg: (angle * 180) / Math.PI, zenithDeg: (zenith * 180) / Math.PI }
}

/** The files that began in a span of time, oldest first and each once. They lie in a folder for each hour. */
async function list(satellite: Satellite, product: string, start: string, fromMs: number, toMs: number, options: ListOptions): Promise<{ key: string; startMs: number; endMs: number }[]> {
  const hours = Array.from({ length: Math.floor(toMs / HOUR_MS) - Math.floor(fromMs / HOUR_MS) + 1 }, (_, i) => (Math.floor(fromMs / HOUR_MS) + i) * HOUR_MS)
  const keys = await Promise.all(hours.map((ms) => {
    const day = Math.floor((ms - Date.UTC(new Date(ms).getUTCFullYear(), 0, 1)) / (24 * HOUR_MS)) + 1
    const [year, hour] = [new Date(ms).getUTCFullYear(), String(new Date(ms).getUTCHours()).padStart(2, '0')]
    return twice(() => listKeys(satellite.bucket, `${product}/${year}/${String(day).padStart(3, '0')}/${hour}/${start}`, options), options.signal)
  }))
  // A file made again has the same start, and sorts later.
  const byStart = new Map<number, { key: string; startMs: number; endMs: number }>()
  for (const key of keys.flat().sort()) {
    const [startMs, endMs] = [stamp(key, 's'), stamp(key, 'e')]
    if (startMs >= fromMs && startMs <= toMs && endMs >= startMs) byStart.set(startMs, { key, startMs, endMs })
  }
  return [...byStart.values()].sort((a, b) => a.startMs - b.startMs)
}

/** Such as s20263581901173: year, day of the year, hour, minute, second and tenth of a second. */
function stamp(key: string, letter: 's' | 'e'): number {
  const t = new RegExp(`_${letter}(\\d{4})(\\d{3})(\\d\\d)(\\d\\d)(\\d\\d)(\\d)(?=[_.].*\\.nc$)`).exec(key)?.slice(1).map(Number)
  return t ? Date.UTC(t[0]!, 0, t[1], t[2], t[3], t[4], t[5]! * 100) : NaN
}
