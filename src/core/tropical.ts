/** Hurricanes and tropical storms, as the National Hurricane Center publishes them. Everything it sends is treated as untrusted. */

import { MS_PER_KNOT, speed, speedFrom, speedIn, type SpeedUnit } from './format'
import { readRows, readShapes, type Line } from './shapefile'

/** By the highest wind: depression, storm, hurricane, major hurricane. */
export type Strength = 'D' | 'S' | 'H' | 'M'
/** From weak to strong. The colors are Hookline's own. The letters are those of the center's maps. */
export const STRENGTHS: readonly { strength: Strength; name: string; color: string }[] = [
  { strength: 'D', name: 'Depression', color: '#a9bccb' },
  { strength: 'S', name: 'Tropical storm', color: '#ffe08a' },
  { strength: 'H', name: 'Hurricane', color: '#ff9a3d' },
  { strength: 'M', name: 'Major hurricane', color: '#ff5a5a' },
]
export const strengthOf = (strength: Strength) => STRENGTHS.find((s) => s.strength === strength)!

/** The codes of the column TCWW. Most urgent first. */
export type CoastKind = 'HWR' | 'HWA' | 'TWR' | 'TWA'
/** Red, pink, blue and yellow as on the center's own maps, lightened so that they show on a dark map. */
export const COAST_KINDS: readonly { kind: CoastKind; name: string; color: string }[] = [
  { kind: 'HWR', name: 'Hurricane Warning', color: '#ff3b3b' },
  { kind: 'HWA', name: 'Hurricane Watch', color: '#ff9ad5' },
  { kind: 'TWR', name: 'Tropical Storm Warning', color: '#5b9bff' },
  { kind: 'TWA', name: 'Tropical Storm Watch', color: '#ffe94d' },
]

export interface ForecastPoint {
  /** Hours after the advisory. */
  hours: number
  timeMs: number
  lat: number
  lon: number
  windKt: number
  strength: Strength
}

/** One forecast advisory as it is drawn. */
export interface Forecast {
  advisory: string
  issuedMs: number
  /** What the center calls the storm: "Potential Tropical Cyclone One". */
  fullName: string
  /** Polygons, each with its outer ring first and then its holes. */
  cone: Line[][]
  track: Line[]
  points: ForecastPoint[]
  coast: { kind: CoastKind; lines: Line[] }[]
}

export interface ForecastFile { url: string; advisory: string; issuedMs: number; version: string }

/** A storm in the list of active ones. */
export interface ListedStorm {
  id: string
  name: string
  type: string
  windKt: number
  pressureMb: number | null
  lat: number
  lon: number
  /** Null when the list does not say. */
  move: { towardDeg: number; ms: number } | null
  /** When it was there and as strong as this. */
  asOfMs: number
  /** Of the newest public advisory, which can be one between two forecasts: "20A". */
  advisory: string
  /** The file with the newest forecast. `version` changes when the file does. Null when there is none, and `unreadable` when the list names one that makes no sense. */
  file: ForecastFile | 'unreadable' | null
}

export interface TropicalStorm extends Omit<ListedStorm, 'file'> {
  /** The newest that could be loaded. */
  forecast: Forecast | null
  /** There is a newer forecast that could not be loaded yet. */
  forecastLate: boolean
}

type Fields = Record<string, unknown>
const isObject = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v)
const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max).trim() : '')
/** Some numbers come as text. */
const number = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) ? n : null
}
const time = (v: unknown): number | null => {
  const ms = typeof v === 'string' ? Date.parse(v) : NaN
  return Number.isFinite(ms) ? ms : null
}
const within = (v: unknown, low: number, high: number): number | null => {
  const n = number(v)
  return n !== null && n >= low && n <= high ? n : null
}
/** "020A" as people say it: "20A". */
const plainAdvisory = (v: unknown): string => /^0*(\d{1,3}[A-Z]?)$/.exec(text(v, 5))?.[1] ?? ''

/** Only these are downloaded, whatever the list names. */
const FILE = /^https:\/\/(www\.)?(nhc\.noaa|hurricanes)\.gov\/gis\/forecast\/archive\/[a-z0-9_]{1,60}\.zip$/i

/**
 * The storms in CurrentStorms.json. Throws when the reply is not such a list, so that it is never
 * read as "no storms". `unread`: how many storms are in it that make no sense, which must be said.
 * Source: NHC Tropical Cyclone Status JSON File Reference (2019). Wind there is in knots, movement in miles per hour.
 */
export function parseStormList(json: unknown): { storms: ListedStorm[]; unread: number } {
  if (!isObject(json) || !Array.isArray(json['activeStorms'])) throw new Error('The reply is not a list of storms')
  const all = json['activeStorms'].map(readStorm)
  const storms = all.filter((s) => s !== null)
  return { storms, unread: all.length - storms.length }
}

function readStorm(s: unknown): ListedStorm | null {
  if (!isObject(s)) return null
  const id = text(s['id'], 20).toLowerCase()
  const name = text(s['name'], 40)
  const [lat, lon, windKt, asOfMs] = [within(s['latitudeNumeric'], -90, 90), within(s['longitudeNumeric'], -180, 180), within(s['intensity'], 0, 250), time(s['lastUpdate'])]
  if (!/^[a-z]{2}\d{6}$/.test(id) || !name || lat === null || lon === null || windKt === null || asOfMs === null) return null
  const [towardDeg, mph] = [within(s['movementDir'], 0, 360), within(s['movementSpeed'], 0, 150)]
  const [cone, advisory] = [s['trackCone'], s['publicAdvisory']].map((v) => (isObject(v) ? v : {})) as [Fields, Fields]
  const url = text(cone['zipFile'], 300)
  const issuedMs = time(cone['issuance'])
  return {
    id, name, lat, lon, windKt, asOfMs,
    type: text(s['classification'], 5).toUpperCase(),
    pressureMb: within(s['pressure'], 800, 1100),
    move: towardDeg === null || mph === null ? null : { towardDeg, ms: speedFrom(mph, 'mph') },
    advisory: plainAdvisory(advisory['advNum']),
    file: FILE.test(url) && issuedMs !== null ? { url, advisory: plainAdvisory(cone['advNum']), issuedMs, version: text(cone['fileUpdateTime'], 40) } : isObject(s['trackCone']) ? 'unreadable' : null,
  }
}

/** The files of the archive that hold what is drawn. */
export const FORECAST_FILE = /(_5day_(lin|pgn|pts)|_ww_wwlin)\.(shp|dbf)$/i

/**
 * Reads the shapefiles of one forecast advisory. Throws when there is no cone in them.
 * Source for the columns: the center's own descriptions, in the .shp.xml files of the same archive.
 */
export function readForecast(files: ReadonlyMap<string, Uint8Array>, { advisory, issuedMs }: { advisory: string; issuedMs: number }): Forecast {
  const part = (end: string): { rows: Record<string, string>[]; shapes: Line[][] } | null => {
    const file = (type: string) => [...files].find(([name]) => name.toLowerCase().endsWith(`${end}.${type}`))?.[1]
    const [shp, dbf] = [file('shp'), file('dbf')]
    if (!shp || !dbf) return null
    const [shapes, rows] = [readShapes(shp), readRows(dbf)]
    if (shapes.length !== rows.length) throw new Error(`The shapes and the rows of ${end} do not match`)
    return { shapes, rows }
  }
  const [cone, track, marks, coast] = [part('_5day_pgn'), part('_5day_lin'), part('_5day_pts'), part('_ww_wwlin')]
  if (!cone || !track || !marks) throw new Error('The forecast has no cone, track or points')
  const near = marks.shapes[0]?.[0]?.[0]?.[0] ?? 0
  const drawn = (shapes: Line[][]) => shapes.flat().filter((line) => line.length > 1).map((line) => unbroken(line, near))
  const polygons = polygonsOf(drawn(cone.shapes))
  if (polygons.length === 0) throw new Error('The forecast has an empty cone')
  const points = marks.rows.flatMap((row, i): ForecastPoint[] => {
    const place = marks.shapes[i]?.[0]
    const [hours, windKt] = [within(row['TAU'], 0, 240), within(row['MAXWIND'], 0, 250)]
    if (!place?.[0] || hours === null || windKt === null) return []
    const [lon, lat] = unbroken(place, near)[0]!
    return [{ hours, lat, lon, windKt, strength: STRENGTHS.find((s) => s.strength === row['DVLBL'])?.strength ?? strengthAt(windKt), timeMs: validTime(row['VALIDTIME'] ?? '', issuedMs, hours) }]
  }).sort((a, b) => a.hours - b.hours)
  return {
    advisory, issuedMs, points, cone: polygons, track: drawn(track.shapes),
    fullName: text(marks.rows[0]?.['STORMNAME'], 80),
    // The most urgent kind comes last, so that it is drawn on top.
    coast: COAST_KINDS.toReversed().flatMap(({ kind }) => {
      const lines = drawn((coast?.shapes ?? []).filter((_, i) => coast!.rows[i]!['TCWW'] === kind))
      return lines.length > 0 ? [{ kind, lines }] : []
    }),
  }
}

/** Without jumps at the date line, and on the same side of the map as `near`. */
function unbroken(line: Line, near: number): Line {
  let before = near
  return line.map(([lon, lat]) => {
    before = lon + 360 * Math.round((before - lon) / 360)
    return [before, lat]
  })
}

/** Rings that run clockwise are outlines, and the others are holes in the outline before them: ESRI Shapefile Technical Description (1998), page 8. */
function polygonsOf(rings: Line[]): Line[][] {
  const polygons: Line[][] = []
  for (const ring of rings.filter((r) => r.length >= 4)) {
    const last = polygons.at(-1)
    if (last && twiceArea(ring) > 0) last.push(ring)
    else polygons.push([ring])
  }
  return polygons
}
/** Above 0 when the ring runs counterclockwise. The shoelace formula: Braden, "The Surveyor's Area Formula", College Math. J. 17 (1986), 326-337. */
const twiceArea = (ring: Line): number => ring.reduce((sum, [x, y], i) => {
  const [x2, y2] = ring[(i + 1) % ring.length]!
  return sum + x * y2 - x2 * y
}, 0)

const [HOUR_MS, DAY_MS] = [3_600_000, 86_400_000]
/** "10/1200" is the 10th at 12:00 UTC. The month is the one that fits the advisory. The first point is where the storm is as the advisory comes out. */
function validTime(written: string, issuedMs: number, hours: number): number {
  const about = issuedMs + hours * HOUR_MS
  const [, day, hour, minute] = /^(\d{2})\/(\d{2})(\d{2})$/.exec(written) ?? []
  if (hours === 0 || !day) return about
  const then = new Date(about)
  const fits = [-1, 0, 1].map((months) => Date.UTC(then.getUTCFullYear(), then.getUTCMonth() + months, Number(day), Number(hour), Number(minute)))
    .sort((a, b) => Math.abs(a - about) - Math.abs(b - about))[0]!
  return Math.abs(fits - about) <= DAY_MS ? fits : about
}

/**
 * The lowest wind in knots of categories 1 to 5. Source: NHC, "Saffir-Simpson Hurricane Wind Scale" (nhc.noaa.gov/aboutsshws.php).
 * Major hurricanes are those of category 3 and up.
 */
const CATEGORY_KT = [64, 83, 96, 113, 137]
/** A tropical storm has winds of 34 knots or more: NHC, "Glossary of NHC Terms" (nhc.noaa.gov/aboutgloss.shtml). */
const STORM_KT = 34
/** 0 below hurricane strength. */
export const categoryOf = (windKt: number): number => CATEGORY_KT.filter((least) => windKt >= least).length
export const strengthAt = (windKt: number): Strength => (categoryOf(windKt) >= 3 ? 'M' : categoryOf(windKt) > 0 ? 'H' : windKt >= STORM_KT ? 'S' : 'D')

/** The names behind the codes: NHC Tropical Cyclone Status JSON File Reference (2019). */
const TYPES: Readonly<Record<string, string>> = {
  TD: 'Tropical Depression', STD: 'Subtropical Depression', TS: 'Tropical Storm', STS: 'Subtropical Storm', HU: 'Hurricane', TY: 'Typhoon',
  PTC: 'Post-Tropical Cyclone', PC: 'Potential Tropical Cyclone',
}
/**
 * "Hurricane Milton". The list is newer than the forecast between two forecasts, so its code goes first.
 * The two codes that begin with P have been mixed up in other files of the center, so there its own full name decides.
 */
export function titleOf({ type, name, forecast }: Pick<TropicalStorm, 'type' | 'name' | 'forecast'>): string {
  const full = forecast?.fullName ?? ''
  if (type.startsWith('P') && /^(Post|Potential)/i.test(full) && full.toLowerCase().endsWith(name.toLowerCase())) return full
  return `${Object.hasOwn(TYPES, type) ? TYPES[type] : 'Storm'} ${name}`
}

/** Wind in the unit asked for. Miles per hour go to the nearest 5, as in the center's advisories, so that both say the same. */
export function windText(windKt: number, unit: SpeedUnit): string {
  const ms = windKt * MS_PER_KNOT
  return unit === 'mph' ? `${Math.round(speedIn(ms, 'mph') / 5) * 5} mph` : speed(ms, unit)
}

/** "Category 3, winds up to 125 mph". Only hurricanes have a category, so a storm that has turned into another kind gets none. */
export function strengthText({ type, windKt }: Pick<TropicalStorm, 'type' | 'windKt'>, unit: SpeedUnit): string {
  const category = type === 'HU' || type === 'TY' ? categoryOf(windKt) : 0
  return `${category > 0 ? `Category ${category}, winds` : 'Winds'} up to ${windText(windKt, unit)}`
}

export const officeOf = (id: string): string => (id.startsWith('cp') ? 'Central Pacific Hurricane Center' : 'National Hurricane Center')

/** The server lets the list be kept for 5 minutes, so it is asked for as often. */
export const LIST_MS = 5 * 60_000
/** Three checks without a good answer. */
export const LIST_LATE_MS = 3 * LIST_MS
/** Forecasts come every 6 hours: NHC, "NHC and CPHC Products" (nhc.noaa.gov/aboutnhcprod.shtml). With half as much again, one is missing. */
export const FORECAST_OLD_MS = 9 * HOUR_MS
