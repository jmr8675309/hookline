/**
 * Storm tracks (product 58), the storm table that comes with composite
 * reflectivity (product 37) and rotation (product 141). The radar's own software
 * makes these. Track positions come from the drawing part of the file, because the
 * text table stops at 34 storms. The storm table holds the 32 strongest. Layout from the NWS document for RPG to class 1 users (2620001).
 */
import { nexradTimeMs } from '../level2/records'

const TEXT_HEADER_BYTES = 30
const HEADER_BYTES = 120
export const [TRACKS, TABLE, ROTATION] = [58, 37, 141]

export interface Movement {
  /** Where the storm comes from, as with wind. */
  fromDeg: number
  knots: number
}
export interface Polar { azDeg: number; km: number }
export interface TrackRow extends Polar {
  id: string
  /** Null when the radar gives none, as for a new storm. */
  movement: Movement | null
  forecast: (Polar & { minutes: number })[]
}
export interface TableRow {
  /** TVS is the radar's mark for a tight rotation. It is not proof of a tornado. */
  tvs: boolean
  /** Null when the storm is too far away to tell. */
  hail: { chance: number; severeChance: number; maxInches: number; under: boolean } | null
  vil: number
  maxDbz: number
  topKft: number
  /** The highest beam still saw the storm, so the top is higher. */
  topAtLeast?: true
}
export interface RotationRow extends Polar {
  /** The radar's own number, which stays the same from scan to scan. */
  number: number
  /** Strength from 1 to 25. */
  rank: number
  lowLevel: boolean
  storm: string
  lowKnots: number
  maxKnots: number
  baseKft: number
  /** The lowest beam still saw it, so the base is lower. */
  baseUnder?: true
  tvs: boolean
}
export interface StormFile<T> {
  lat: number
  lon: number
  timeMs: number
  rows: T
}

const RANGE = String.raw`\s*(\d{1,3})\/\s*(\d{1,3})`
const MOVEMENT = new RegExp(String.raw`^\S?\s+([A-Z]\d)\s${RANGE}\s+(\d{1,3})\/\s*(\d{1,3})\s`)
// A byte before each line gives its length, and can happen to be a printable character.
const CELL = new RegExp(String.raw`^\S?\s+([A-Z]\d)\s${RANGE}\s+(\S+)\s+(?:NONE|\d+L?)\s+(?:UNKNOWN|(\d{1,3})\/\s*(\d{1,3})\/\s*([<>]?)\s*(\d*\.?\d+))\s+[<>]?\s*(\d+)\s+(\d+)\s+[<>]?\s*[\d.]+\s+([<>]?)\s*([\d.]+)`)
const CIRCULATION = new RegExp(String.raw`^(?:\D\s*|\s+)(\d{1,3})\s${RANGE}\s+(\d{1,2})(L?)\s+([A-Z]\d)?\s+(\d+)\s+\d+\s+([<>]?)\s*(\d+)\s+[<>]?\s*\d+\s+\d+\s+\d+\s+(\d+)\s+([YN])\b`)

/** Exact by definition: NIST Special Publication 811 (2008), appendix B. */
const KM_PER_NM = 1.852
/** Positions are in steps of a quarter kilometer east and north of the radar. */
const STEPS_PER_KM = 4
const FORECAST_MINUTES = 15
/** Kinds of drawing packets: a storm's name and place, its forecast path, and a line in that path. */
const [NAME, FORECAST, LINE] = [15, 24, 6]

export function parseTracks(file: Uint8Array): StormFile<TrackRow[]> {
  return read(file, TRACKS, (lines, message) => {
    const said = new Map<string, Movement>()
    for (const line of lines) {
      const m = MOVEMENT.exec(line)
      if (m) said.set(m[1]!, { fromDeg: Number(m[4]), knots: Number(m[5]) })
    }
    const rows: TrackRow[] = []
    for (const { code, data } of drawing(message)) {
      if (code === NAME && data.byteLength >= 6) {
        const id = String.fromCharCode(data.getUint8(4), data.getUint8(5))
        rows.push({ id, ...polar(data.getInt16(0), data.getInt16(2)), movement: said.get(id) ?? null, forecast: [] })
      } else if (code === FORECAST && rows.length > 0) {
        // The line starts at the storm, and turns at each forecast place.
        const row = rows.at(-1)!
        const line = [...packets(data)].find((p) => p.code === LINE)?.data
        if (!line) continue
        const steps = Array.from({ length: Math.floor(line.byteLength / 4) }, (_, i) => [line.getInt16(4 * i), line.getInt16(4 * i + 2)] as const)
        row.forecast = steps.slice(1).map(([x, y], i) => ({ minutes: FORECAST_MINUTES * (i + 1), ...polar(x, y) }))
        if (!row.movement && steps.length > 1) {
          const { azDeg, km } = polar(steps[1]![0] - steps[0]![0], steps[1]![1] - steps[0]![1])
          row.movement = { fromDeg: Math.round(azDeg + 180) % 360, knots: Math.round((km * 60) / FORECAST_MINUTES / KM_PER_NM) }
        }
      }
    }
    return rows
  })
}

function polar(east: number, north: number): Polar {
  return { azDeg: ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360, km: Math.hypot(east, north) / STEPS_PER_KM }
}

/** The packets of the drawing part. There is none when the radar has nothing to report. */
function* drawing(message: DataView): Generator<{ code: number; data: DataView }> {
  const start = message.getUint32(108) * 2
  if (start === 0) return
  const layers = message.getUint16(start + 8)
  let at = start + 10
  for (let i = 0; i < layers; i++) {
    const length = message.getUint32(at + 2)
    yield* packets(new DataView(message.buffer, message.byteOffset + at + 6, length))
    at += 6 + length
  }
}

function* packets(data: DataView): Generator<{ code: number; data: DataView }> {
  for (let at = 0; at + 4 <= data.byteLength; ) {
    const length = data.getUint16(at + 2)
    if (at + 4 + length > data.byteLength) throw new Error('Storm file has a packet that is cut off')
    yield { code: data.getUint16(at), data: new DataView(data.buffer, data.byteOffset + at + 4, length) }
    at += 4 + length
  }
}

export function parseTable(file: Uint8Array): StormFile<Map<string, TableRow>> {
  return read(file, TABLE, (lines) => new Map(lines.flatMap((line) => {
    const m = CELL.exec(line)
    if (!m) return []
    return [[m[1]!, {
      tvs: m[4] === 'TVS',
      hail: m[5] === undefined ? null : { severeChance: Number(m[5]), chance: Number(m[6]), under: m[7] === '<', maxInches: Number(m[8]) },
      vil: Number(m[9]), maxDbz: Number(m[10]), topKft: Number(m[12]), ...(m[11] === '>' ? { topAtLeast: true as const } : {}),
    }] as const]
  })))
}

export function parseRotation(file: Uint8Array): StormFile<RotationRow[]> {
  return read(file, ROTATION, (lines) => lines.flatMap((line) => {
    const m = CIRCULATION.exec(line)
    if (!m) return []
    return [{
      number: Number(m[1]), azDeg: Number(m[2]), km: Number(m[3]) * KM_PER_NM, rank: Number(m[4]), lowLevel: m[5] === 'L', storm: m[6] ?? '',
      lowKnots: Number(m[7]), baseKft: Number(m[9]), ...(m[8] === '<' ? { baseUnder: true as const } : {}), maxKnots: Number(m[10]), tvs: m[11] === 'Y',
    }]
  }))
}

function read<T>(file: Uint8Array, code: number, rows: (lines: string[], message: DataView) => T): StormFile<T> {
  const message = file.subarray(TEXT_HEADER_BYTES)
  if (message.length < HEADER_BYTES) throw new Error('Storm file is cut off')
  const view = new DataView(message.buffer, message.byteOffset, message.byteLength)
  const found = view.getUint16(30)
  if (found !== code) throw new Error(`Expected Level 3 product ${code}, not ${found}`)
  if (message.length < view.getUint32(8)) throw new Error('Storm file is cut off')
  const [lat, lon] = [view.getInt32(20) / 1000, view.getInt32(24) / 1000]
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error('Storm file has no usable position')
  return { lat, lon, timeMs: nexradTimeMs(view.getUint16(40), view.getUint32(42) * 1000), rows: rows(textLines(message.subarray(HEADER_BYTES)), view) }
}

/** Runs of printable characters. The bytes between them say how each line is drawn. */
function textLines(bytes: Uint8Array): string[] {
  return new TextDecoder('latin1').decode(bytes).split(/[^ -~]+/).filter((line) => line.length > 25)
}
