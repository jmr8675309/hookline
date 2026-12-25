/**
 * Level 2 messages: finds the type 31 (digital radar data) radials and groups
 * them into sweeps. Layout from the NWS WSR-88D interface control document
 * for RDA to RPG messages (2620002). All fields are big-endian.
 */
import type { Moment, MomentSweep, Volume } from '../types'
import { TruncatedFileError, ascii, inflateRecord, nexradTimeMs, splitRecords } from './records'

/** Legacy communications bytes in front of every message. */
const PREFIX_BYTES = 12
const MESSAGE_HEADER_BYTES = 16
/** Every message except type 31 fills a frame of this size. */
const FRAME_BYTES = 2432
const RADIAL_TYPE = 31
/** Volume coverage pattern: the angles this scan was told to visit. */
const PLAN_TYPE = 5
const PLAN_HEADER_BYTES = 22
const PLAN_CUT_BYTES = 46
const PLAN_MAX_CUTS = 32
/** The dish stays within about 0.05 degrees of the plan. Further off, distrust the plan. */
const PLAN_TOLERANCE_DEG = 0.2
/** A scan takes minutes, so a file header further than this from its radials is damaged. */
const HEADER_TOLERANCE_MS = 3_600_000
/** No radar tower is taller. The tallest are about 40 m. */
const MAX_TOWER_M = 100
/** Radial status of the last radial in a finished scan, also when upper tilts were skipped. */
const END_OF_SCAN = 4
/** Within a scan the dish never pauses for more than a few seconds. */
const MAX_PAUSE_MS = 30_000
const RADIAL_HEADER_BYTES = 32
const MOMENT_HEADER_BYTES = 28

const MOMENTS: readonly Moment[] = ['REF', 'VEL', 'SW', 'ZDR', 'PHI', 'RHO']

interface MomentBlock {
  moment: Moment
  gateCount: number
  firstGateM: number
  gateM: number
  wordSize: 8 | 16
  scale: number
  offset: number
  data: Uint8Array
}

interface Radial {
  timeMs: number
  azimuthDeg: number
  elevationDeg: number
  elevationNumber: number
  azWidthDeg: 0.5 | 1
  antennaM: number | null
  nyquistMs: number | null
  endsScan: boolean
  blocks: MomentBlock[]
  /** Which record of the file it was read from. */
  record: number
}

/** One turn of the dish: the radials that share an elevation number, as sweeps. */
export interface Cut {
  number: number
  /** The first and the last record that hold its radials. */
  from: number
  to: number
  sweeps: MomentSweep[]
}

/** For reading a part of a scan whose whole was read before. */
export interface KnownScan {
  /** The planned angles, as the whole scan gave them. The part may not hold them. */
  plan: readonly number[]
  /** Make sweeps of these elevation numbers alone. */
  only: ReadonlySet<number>
}

/** Decodes a whole file on the calling thread. */
export function decodeVolume(file: Uint8Array): Volume {
  const { icao, startMs, records } = splitRecords(file)
  return decodeInflated(icao, startMs, records.map(inflateRecord))
}

/**
 * The part of `decodeVolume` after inflating. A worker pool can run
 * `inflateRecord` on each record in any order, then pass the results here in
 * file order.
 */
export function decodeInflated(site: string, startMs: number, inflated: Uint8Array[]): Volume {
  return decodeCuts(site, startMs, inflated).volume
}

/**
 * The same, and also which turn of the dish each sweep came from, and which records hold it.
 * Given only some records of a scan and what is `known` of it, the sweeps of the wanted cuts
 * come out as they do from the whole scan, as long as all records of those cuts are given.
 * The volume and the record numbers then describe the part, not the scan.
 */
export function decodeCuts(site: string, startMs: number, inflated: Uint8Array[], known?: KnownScan): { volume: Volume; cuts: Cut[]; plan: number[] } {
  const plan: number[] = [...(known?.plan ?? [])]
  const radials = inflated.flatMap((record, at) => readRadials(record, plan, at))
  if (radials.length === 0) throw new Error(`No radials in the ${site} scan`)

  // Group by elevation number, not angle: one scan can visit the same low
  // angle several times, and each visit is a separate sweep.
  const byElevation = groupBy(radials, (r) => r.elevationNumber)
  // The header sits outside the checksums that protect the radials.
  const antennaM = radials.find((r) => r.antennaM !== null)?.antennaM
  const firstMs = radials.reduce((min, r) => Math.min(min, r.timeMs), Infinity)
  const cuts = [...byElevation]
    .filter(([number]) => !known || known.only.has(number))
    .map(([number, group]): Cut => ({ number, from: group[0]!.record, to: group.at(-1)!.record, sweeps: buildSweeps(group, plan[number - 1]) }))
  const volume = {
    site,
    ...(typeof antennaM === 'number' ? { antennaM } : {}),
    startMs: Math.abs(startMs - firstMs) > HEADER_TOLERANCE_MS ? firstMs : startMs,
    finished: isOneWholeScan(radials),
    sweeps: cuts.flatMap((cut) => cut.sweeps),
  }
  return { volume, cuts, plan }
}

/**
 * After an outage, one file can hold the start of one scan and the end of a later
 * one. Then the end mark is there, but time jumps or the tilts start over.
 */
function isOneWholeScan(radials: Radial[]): boolean {
  const unbroken = radials.every((r, i) => {
    const before = radials[i - 1]
    return !before || (r.elevationNumber >= before.elevationNumber && Math.abs(r.timeMs - before.timeMs) <= MAX_PAUSE_MS)
  })
  return unbroken && radials.at(-1)!.endsScan
}

/** Fills `plan` from the first scan plan it meets: one angle per elevation number. `at` is the place of the record in the file. */
function readRadials(record: Uint8Array, plan: number[], at: number): Radial[] {
  const view = new DataView(record.buffer, record.byteOffset, record.byteLength)
  const radials: Radial[] = []
  let pos = 0
  while (pos < record.length) {
    const header = pos + PREFIX_BYTES
    const body = header + MESSAGE_HEADER_BYTES
    if (body > record.length) throw new TruncatedFileError('A message header is cut off')

    const type = view.getUint8(header + 3)
    if (type !== RADIAL_TYPE) {
      if (type === PLAN_TYPE && plan.length === 0) plan.push(...readPlan(view, body))
      pos += FRAME_BYTES
      continue
    }
    // Size counts halfwords and includes the message header, not the prefix.
    const end = header + view.getUint16(header) * 2
    if (end > record.length || end < body + RADIAL_HEADER_BYTES) {
      throw new TruncatedFileError('A radial is cut off')
    }
    radials.push(readRadial(record.subarray(body, end), at))
    pos = end
  }
  return radials
}

/** Angles are signed 16-bit fractions of a circle. A table that makes no sense is ignored. */
function readPlan(view: DataView, body: number): number[] {
  if (body + PLAN_HEADER_BYTES > view.byteLength) return []
  const count = view.getUint16(body + 6)
  const end = body + PLAN_HEADER_BYTES + count * PLAN_CUT_BYTES
  if (count > PLAN_MAX_CUTS || end > view.byteLength) return []
  return Array.from({ length: count }, (_, i) => (view.getInt16(body + PLAN_HEADER_BYTES + i * PLAN_CUT_BYTES) * 360) / 65536)
}

/** `body` is one type 31 message without its header. Block pointers count from its start. */
function readRadial(body: Uint8Array, record: number): Radial {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength)
  if (view.getUint8(16) !== 0) throw new Error('Compressed radials are not supported')

  const blockCount = view.getUint16(30)
  if (RADIAL_HEADER_BYTES + 4 * blockCount > body.length) {
    throw new TruncatedFileError('Radial block pointers are cut off')
  }
  const blocks: MomentBlock[] = []
  let antennaM: number | null = null
  let nyquistMs: number | null = null
  for (let i = 0; i < blockCount; i++) {
    const start = view.getUint32(RADIAL_HEADER_BYTES + 4 * i)
    if (start === 0) continue // unused pointer
    antennaM ??= readAntennaM(body, view, start)
    nyquistMs ??= readNyquist(body, view, start)
    const block = readMomentBlock(body, view, start)
    if (block) blocks.push(block)
  }

  return {
    timeMs: nexradTimeMs(view.getUint16(8), view.getUint32(4)),
    azimuthDeg: view.getFloat32(12),
    azWidthDeg: view.getUint8(20) === 1 ? 0.5 : 1,
    elevationNumber: view.getUint8(22),
    elevationDeg: view.getFloat32(24),
    antennaM,
    nyquistMs,
    endsScan: view.getUint8(21) === END_OF_SCAN,
    blocks,
    record,
  }
}

/** Ground height plus tower height, from the volume block. Null for any other block. */
function readAntennaM(body: Uint8Array, view: DataView, start: number): number | null {
  if (start + 20 > body.length || ascii(body, start, 4) !== 'RVOL') return null
  const groundM = view.getInt16(start + 16)
  const towerM = view.getUint16(start + 18)
  // Airport radars (names in T) give the height of the antenna above the sea in both places.
  if (towerM === groundM && ascii(body, 0, 1) === 'T') return groundM
  return towerM > 0 && towerM <= MAX_TOWER_M ? groundM + towerM : null
}

/** From the radial block, in steps of 0.01 m/s. Null for any other block. */
function readNyquist(body: Uint8Array, view: DataView, start: number): number | null {
  if (start + 18 > body.length || ascii(body, start, 4) !== 'RRAD') return null
  const speed = view.getInt16(start + 16) / 100
  return speed > 0 ? speed : null
}

/** Returns null for blocks that are not one of our moments. */
function readMomentBlock(body: Uint8Array, view: DataView, start: number): MomentBlock | null {
  if (start + 4 > body.length) throw new TruncatedFileError('A data block is cut off')
  if (ascii(body, start, 1) !== 'D') return null
  const name = ascii(body, start + 1, 3).trim()
  const moment = MOMENTS.find((m) => m === name)
  if (!moment) return null

  const dataStart = start + MOMENT_HEADER_BYTES
  if (dataStart > body.length) throw new TruncatedFileError(`${name} block is cut off`)
  const gateCount = view.getUint16(start + 8)
  const wordSize = view.getUint8(start + 19)
  if (wordSize !== 8 && wordSize !== 16) throw new Error(`${name} has word size ${wordSize}`)
  const dataEnd = dataStart + (gateCount * wordSize) / 8
  if (dataEnd > body.length) throw new TruncatedFileError(`${name} gates are cut off`)
  const scale = view.getFloat32(start + 20)
  if (!(scale > 0 && scale < Infinity)) throw new Error(`${name} has scale ${scale}`)

  return {
    moment,
    gateCount,
    firstGateM: view.getUint16(start + 10),
    gateM: view.getUint16(start + 12),
    wordSize,
    scale,
    offset: view.getFloat32(start + 24),
    data: body.subarray(dataStart, dataEnd),
  }
}

/** One sweep per moment present. Radials stay in the order they were scanned. */
function buildSweeps(radials: Radial[], plannedDeg: number | undefined): MomentSweep[] {
  const elevationDeg = median(radials.map((r) => r.elevationDeg))
  const usePlan = plannedDeg !== undefined && Math.abs(plannedDeg - elevationDeg) <= PLAN_TOLERANCE_DEG
  const rows = radials.flatMap((radial) => radial.blocks.map((block) => ({ radial, block })))
  // Airport radars leave the gates out of beams that they may not send. Those beams
  // give another first gate, but they are still part of the circle.
  const firstGateM = (b: MomentBlock) =>
    (b.gateCount > 0 ? b : rows.find(({ block: o }) => o.gateCount > 0 && o.moment === b.moment && o.gateM === b.gateM)?.block ?? b).firstGateM
  // Rows share an array only if a raw code and a gate index mean the same in
  // all of them. Normally that is one group per moment.
  const groups = groupBy(rows, ({ radial, block: b }) =>
    [b.moment, b.scale, b.offset, firstGateM(b), b.gateM, radial.azWidthDeg].join(),
  )

  return [...groups.values()]
    .map((group): MomentSweep => {
      const { radial, block } = group[0]!
      const gateCount = Math.max(...group.map((row) => row.block.gateCount))
      // Zero is the below-threshold code, so short radials need no padding step.
      const raw = new Uint16Array(group.length * gateCount)
      group.forEach((row, i) => copyGates(row.block, raw, i * gateCount))
      return {
        moment: block.moment,
        elevationDeg,
        ...(usePlan ? { plannedDeg } : {}),
        startMs: radial.timeMs,
        azimuthsDeg: Float32Array.from(group, (row) => row.radial.azimuthDeg),
        azWidthDeg: radial.azWidthDeg,
        gateCount,
        firstGateKm: firstGateM(block) / 1000,
        gateKm: block.gateM / 1000,
        scale: block.scale,
        offset: block.offset,
        raw,
        ...(block.moment === 'VEL' && group.every((row) => row.radial.nyquistMs !== null) ? { nyquistMs: Float32Array.from(group, (row) => row.radial.nyquistMs!) } : {}),
      }
    })
    .sort((a, b) => MOMENTS.indexOf(a.moment as Moment) - MOMENTS.indexOf(b.moment as Moment))
}

function copyGates(block: MomentBlock, raw: Uint16Array, at: number): void {
  const { data, gateCount } = block
  if (block.wordSize === 8) {
    raw.set(data, at)
    return
  }
  for (let i = 0; i < gateCount; i++) raw[at + i] = (data[2 * i]! << 8) | data[2 * i + 1]!
}

function median(values: number[]): number {
  return values.toSorted((a, b) => a - b)[values.length >> 1]!
}

/** Groups keep first-seen order. (`Map.groupBy` is newer than our ES2023 lib.) */
function groupBy<T, K>(items: T[], keyOf: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}
