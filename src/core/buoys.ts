/**
 * Weather buoys and coastal stations, from NOAA's National Data Buoy Center (NDBC).
 *
 * The columns, their units and what they mean: NDBC, "Measurement Descriptions and Units"
 * (ndbc.noaa.gov/faq/measdes.shtml). "MM" stands for a value that was not reported.
 */
import { distanceIn, type DistanceUnit } from './format'

/** The server says that its files keep for 10 minutes, and no station reports more often than about every 5. */
export const BUOYS_MS = 10 * 60_000
/** Later than this, more than one check has failed. */
export const BUOYS_LATE_MS = 30 * 60_000
/** A reading older than this is dim on the map and has no numbers there. */
export const READING_OLD_MS = 2 * 3_600_000
/** Nothing older than this is kept. The file with the newest readings goes back about as far. */
export const READING_KEPT_MS = 3 * 3_600_000
/** Some stations write the time at which a measurement ends, a few minutes ahead. More than this is a wrong clock. */
const AHEAD_MS = 15 * 60_000

/** A value and when it was measured. Many buoys report waves less often than wind, so each has its own time. */
export interface Reading { value: number; timeMs: number }
export interface Wind { ms: number; gustMs: number | null; fromDeg: number | null; timeMs: number }
/** `m` is the significant height: the average of the highest third of all waves. `periodS` belongs to the strongest waves, and `fromDeg` as well. */
export interface Waves { m: number; periodS: number | null; averageS: number | null; fromDeg: number | null; timeMs: number }

export interface Station { name: string; owner: string; type: string; lat: number; lon: number }
export interface Buoy {
  id: string
  /** Null when the list of stations could not be loaded, as are `owner` and `type`. */
  name: string | null
  owner: string | null
  type: string | null
  lat: number
  lon: number
  /** Of its newest report. */
  timeMs: number
  wind: Wind | null
  waves: Waves | null
  pressureMb: Reading | null
  /** Change over three hours. */
  trendMb: Reading | null
  airC: Reading | null
  waterC: Reading | null
  dewC: Reading | null
  visibilityNmi: Reading | null
  /** Above or below mean lower low water. */
  tideFt: Reading | null
}

/** One line of a file. */
export interface Report { id: string; timeMs: number; lat: number | null; lon: number | null; of(column: Column): number | null }

/** What each column can hold. Anything else, such as the 99 and 999 of older files, is no reading. */
const LIMITS = {
  WDIR: [0, 360], WSPD: [0, 98], GST: [0, 98], WVHT: [0, 40], DPD: [0, 40], APD: [0, 40], MWD: [0, 360], PRES: [800, 1100],
  PTDY: [-60, 60], ATMP: [-80, 60], WTMP: [-10, 50], DEWP: [-80, 50], VIS: [0, 90], TIDE: [-60, 60],
} as const
type Column = keyof typeof LIMITS
const COLUMNS = Object.keys(LIMITS) as Column[]
const ID = /^[A-Z0-9]{3,8}$/

/** The lines of one of the center's files. The first line names the columns, so that a moved one is never read as another. */
export function readReports(text: string): Report[] {
  const [head = '', ...lines] = text.split(/\r?\n/)
  const names = head.replace(/^#/, '').trim().split(/\s+/)
  const at = (name: string) => names.indexOf(name)
  const [id, year, month, day, hour, minute] = [at('STN'), Math.max(at('YYYY'), at('YY')), at('MM'), at('DD'), at('hh'), at('mm')] as const
  if (Math.min(id, year, month, day, hour, minute) < 0 || COLUMNS.some((c) => at(c) < 0)) throw new Error('The buoy file does not have the usual columns')
  return lines.flatMap((line) => {
    const cells = line.trim().split(/\s+/)
    if (line.startsWith('#') || cells.length !== names.length) return []
    const number = (i: number) => (/^[+-]?\d+(\.\d+)?$/.test(cells[i] ?? '') ? Number(cells[i]) : null)
    const when = [year, month, day, hour, minute].map(number)
    const name = cells[id]!.toUpperCase()
    if (!ID.test(name) || when.includes(null)) return []
    const [y, mo, d, h, mi] = when as number[]
    return [{
      id: name, timeMs: Date.UTC(y!, mo! - 1, d!, h!, mi!), lat: number(at('LAT')), lon: number(at('LON')),
      of: (column: Column) => {
        const value = number(at(column))
        const [low, high] = LIMITS[column]
        return value !== null && value >= low && value <= high ? value : null
      },
    }]
  })
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

/** The list of stations: `activestations.xml`, where each is one element with all it says in its attributes. */
export function readStations(xml: string): Map<string, Station> {
  if (!xml.includes('<stations') || !xml.trimEnd().endsWith('</stations>')) throw new Error('The list of buoys is not complete')
  const all = new Map<string, Station>()
  for (const [, inside] of xml.matchAll(/<station\s([^>]*)>/g)) {
    const of = Object.fromEntries(Array.from(inside!.matchAll(/([\w-]+)="([^"]*)"/g), ([, name, value]) =>
      [name!, value!.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ENTITIES[e]!).trim()]))
    const { id = '', name = '', owner = '', type = '' } = of
    all.set(id.toUpperCase(), { name, owner, type, lat: Number(of['lat']), lon: Number(of['lon']) })
  }
  return all
}

/**
 * Every station in `newest`, each value from the last report that has it. `earlier` are the reports
 * of the last hours: the newest line of a buoy often has no waves, because those are measured less often.
 */
export function joinReports(newest: readonly Report[], earlier: readonly Report[], stations: ReadonlyMap<string, Station>, nowMs: number): Buoy[] {
  const counts = (r: Report) => r.timeMs > nowMs - READING_KEPT_MS && r.timeMs <= nowMs + AHEAD_MS
  const byId = new Map<string, Report[]>()
  for (const r of [...newest, ...earlier]) {
    if (!counts(r)) continue
    const held = byId.get(r.id)
    if (held) held.push(r)
    else byId.set(r.id, [r])
  }
  return newest.flatMap(({ id, lat, lon }) => {
    // Latest first. Of two for the same minute the one from `newest` stays first.
    const reports = byId.get(id)?.toSorted((a, b) => b.timeMs - a.timeMs)
    byId.delete(id) // A station that is listed twice counts once.
    if (!reports || lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return []
    const last = (column: Column) => reports.find((r) => r.of(column) !== null)
    const reading = (column: Column): Reading | null => {
      const r = last(column)
      return r ? { value: r.of(column)!, timeMs: r.timeMs } : null
    }
    const [wind, waves] = [last('WSPD'), last('WVHT')]
    // Some stations write 0 for a period they did not measure.
    const period = (column: 'DPD' | 'APD') => waves?.of(column) || null
    const station = stations.get(id)
    const buoy = {
      id, name: station?.name || null, owner: station?.owner || null, type: station?.type || null, lat, lon,
      wind: wind ? { ms: wind.of('WSPD')!, gustMs: wind.of('GST'), fromDeg: wind.of('WDIR'), timeMs: wind.timeMs } : null,
      waves: waves ? { m: waves.of('WVHT')!, periodS: period('DPD'), averageS: period('APD'), fromDeg: waves.of('MWD'), timeMs: waves.timeMs } : null,
      pressureMb: reading('PRES'), trendMb: reading('PTDY'), airC: reading('ATMP'), waterC: reading('WTMP'), dewC: reading('DEWP'), visibilityNmi: reading('VIS'), tideFt: reading('TIDE'),
    }
    const times = Object.values(buoy).flatMap((v) => (v !== null && typeof v === 'object' ? [v.timeMs] : []))
    return times.length > 0 ? [{ ...buoy, timeMs: Math.max(...times) }] : []
  })
}

/** On land or on legs, such as a pier, a lighthouse or an oil platform. A station of an unknown kind is not taken for one. */
export const isFixed = ({ type }: Pick<Buoy, 'type'>): boolean => type !== null && !['buoy', 'tao', 'dart', 'usv'].includes(type)
export const kindOf = (b: Pick<Buoy, 'type'>): string => (b.type === null ? 'Station' : b.type === 'oilrig' ? 'Offshore platform' : isFixed(b) ? 'Coastal station' : 'Buoy')

// Heights and temperatures follow the unit of distances: kilometers go with meters and degrees Celsius.
/** NIST SP 811 (2008), appendix B.8: 1 foot = 0.3048 m. */
export const waveText = (m: number, unit: DistanceUnit): string => (unit === 'km' ? `${m.toFixed(1)} m` : `${(m / 0.3048).toFixed(1)} ft`)
/** NIST SP 811 (2008), appendix B.8: °F = °C × 1.8 + 32. */
export const warmth = (c: number, unit: DistanceUnit): string => (unit === 'km' ? `${c.toFixed(1)} °C` : `${Math.round(c * 1.8 + 32) || 0} °F`)
/** 1 nautical mile = 1.852 km, exactly: NIST SP 811 (2008), appendix B.8. */
export const sight = (nmi: number, unit: DistanceUnit): string => `${distanceIn(nmi * 1.852, unit).toFixed(1)} ${unit}`
