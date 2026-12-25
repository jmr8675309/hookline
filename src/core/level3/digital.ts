/**
 * The radar's own products, turned into sweeps. Layout from the NWS document for
 * RPG to class 1 users (2620001AD), meaning of the levels also from the product
 * specification (2620003AD). All fields are big-endian. The documents number
 * header fields as halfwords from 1.
 */
import { TruncatedFileError, ascii, inflateRecord, nexradTimeMs } from '../level2/records'
import { BELOW_THRESHOLD, RANGE_FOLDED, type MomentSweep, type Official } from '../types'

export interface DigitalProduct {
  /**
   * `startMs` is when the radar began this tilt, or the scan for products of a whole scan. It is exact for the
   * first tilt and for repeats. For others it is worked out, and up to 30 s early (a minute in slow clear-air scans).
   */
  sweep: MomentSweep
  /** Three letters, as in the file: `DOX` for KDOX. */
  site: string
  code: number
  /** When the scan began. For a repeated low tilt the file only says when that repeat began, and this is that. */
  volumeMs: number
  /** Set for a low tilt that the radar repeated within one scan. */
  repeat: boolean
  /** Seconds from the start of the scan to the end of this tilt. 0 for products of a whole scan. */
  endS: number
}

const TEXT_HEADER = /^[A-Z]{4}\d{2} [A-Z]{4} \d{6}\r\r\n[A-Z0-9]{3}([A-Z0-9]{3})\r\r\n$/
const TEXT_HEADER_BYTES = 30
/** Message header and product description, 60 halfwords in all. */
const HEADER_BYTES = 120
const SYMBOLOGY_HEADER_BYTES = 16
const RADIAL_PACKET = 16
const RADIAL_PACKET_HEADER_BYTES = 14
const RADIAL_HEADER_BYTES = 6
const GENERIC_PACKET = 28
const GENERIC_HEADER_BYTES = 8
/** Far more than the document allows (1840 gates, 800 beams), so that damage cannot ask for endless memory. */
const MAX_COUNT = 4000

interface Header {
  view: DataView
  /** Signed, unsigned and floating point fields by halfword number. */
  int: (halfword: number) => number
  uint: (halfword: number) => number
  float: (halfword: number) => number
}

/** What each byte in the file becomes, and how to read the result. */
interface Levels {
  codes: Uint16Array
  scale: number
  offset: number
  atLeastBit?: number
}

interface Kind {
  moment: Official | 'CLEAN'
  gateKm: number
  /** The middle of the first gate, when it is not half a gate out. */
  firstGateKm?: number
  /** Made from one tilt. The others are made from the whole scan. */
  tilt?: true
  /** The rain totals come as a line of text when there was no rain. */
  mayBeNull?: true
  levels: (header: Header) => Levels
}

const KINDS: Record<number, Kind> = {
  // The specification puts the first gate where the reflectivity had it. Scans confirm it: the fit with Level 2 is best at 0 km.
  134: { moment: 'VIL', gateKm: 1, firstGateKm: 0, levels: vilLevels },
  135: { moment: 'TOPS', gateKm: 1, levels: topsLevels },
  154: { moment: 'CLEAN', gateKm: 0.25, tilt: true, levels: velocityLevels },
  163: { moment: 'KDP', gateKm: 0.25, tilt: true, levels: kdpLevels },
  165: { moment: 'CLASS', gateKm: 0.25, tilt: true, levels: classLevels },
  170: { moment: 'RAIN1', gateKm: 0.25, mayBeNull: true, levels: rainLevels },
  172: { moment: 'RAINT', gateKm: 0.25, mayBeNull: true, levels: rainLevels },
  177: { moment: 'CLASS', gateKm: 0.25, levels: classLevels },
}
const RATE = 176

export function decodeDigital(file: Uint8Array): DigitalProduct {
  if (file.length < TEXT_HEADER_BYTES) throw new TruncatedFileError('Level 3 text header is cut off')
  const site = TEXT_HEADER.exec(ascii(file, 0, TEXT_HEADER_BYTES))?.[1]
  if (site === undefined) throw new Error('Not a Level 3 product: the text header is missing')
  const message = file.subarray(TEXT_HEADER_BYTES)
  if (message.length < HEADER_BYTES) throw new TruncatedFileError('Level 3 header is cut off')
  const header = readHeader(message)
  const length = header.view.getUint32(8)
  if (message.length < length) throw new TruncatedFileError(`Level 3 message needs ${length} bytes, file has ${message.length}`)

  const code = header.uint(16)
  const kind = KINDS[code]
  if (!kind && code !== RATE) throw new Error(`Level 3 product ${code} is not supported`)
  const levels = kind?.levels(header)
  const volumeMs = nexradTimeMs(header.uint(21), header.view.getUint32(42) * 1000)
  const common = { site, code, volumeMs, repeat: false, endS: 0 }

  if (kind?.mayBeNull && header.int(30) !== 0) {
    const { scale, offset } = levels!
    const nothing = { azimuthsDeg: new Float32Array(), azWidthDeg: 1, gateCount: 0, firstGateKm: kind.gateKm / 2, gateKm: kind.gateKm, raw: new Uint16Array() } as const
    return { ...common, sweep: { moment: kind.moment, elevationDeg: 0, startMs: volumeMs, scale, offset, ...nothing } }
  }

  const symbology = header.view.getUint32(108) * 2 - HEADER_BYTES
  if (symbology < 0) throw new Error(`Level 3 product ${code} has no data`)
  let body = message.subarray(HEADER_BYTES, length)
  if (header.uint(51) === 1) {
    body = inflateRecord(body)
    const expected = header.view.getUint32(102)
    if (body.length !== expected) throw new TruncatedFileError(`Level 3 data inflated to ${body.length} bytes, not ${expected}`)
  }
  const packet = symbology + SYMBOLOGY_HEADER_BYTES
  if (!kind || !levels) {
    return { ...common, sweep: { moment: 'RATE', elevationDeg: 0, startMs: volumeMs, ...readRates(body, packet, header) } }
  }

  const { codes, ...rule } = levels
  const beams = readRadials(body, packet, kind, codes)
  if (!kind.tilt) return { ...common, sweep: { moment: kind.moment, elevationDeg: 0, startMs: volumeMs, ...rule, ...beams } }
  const endS = header.uint(50) >> 5
  const repeat = (header.uint(50) & 31) !== 0
  // The file gives the end of the tilt, not its start. Tilts before it took about as long as this one.
  const number = Math.max(1, header.uint(29))
  const waitMs = repeat ? 0 : Math.round(endS * (1 - 1 / number)) * 1000
  return {
    ...common, repeat, endS,
    sweep: { moment: kind.moment, elevationDeg: header.int(30) / 10, startMs: volumeMs + waitMs, ...rule, ...beams },
  }
}

function readHeader(message: Uint8Array): Header {
  const view = new DataView(message.buffer, message.byteOffset, HEADER_BYTES)
  const at = (halfword: number) => 2 * (halfword - 1)
  return { view, int: (h) => view.getInt16(at(h)), uint: (h) => view.getUint16(at(h)), float: (h) => view.getFloat32(at(h)) }
}

// --- What the levels mean ---

/** Runs `convert` on every byte. Whatever it leaves out becomes "nothing there". */
function table(convert: (byte: number) => number | undefined): Uint16Array {
  return Uint16Array.from({ length: 256 }, (_, byte) => convert(byte) ?? BELOW_THRESHOLD)
}

function checkScale(scale: number, offset = 0): void {
  if (!(scale > 0 && Number.isFinite(scale) && Number.isFinite(offset))) throw new Error(`Level 3 product has a scale of ${scale} and an offset of ${offset}`)
}

/** 0 is below threshold, 1 is range folded, the rest follow the scale in the header. */
function kdpLevels({ float, uint }: Header): Levels {
  const [scale, offset, last] = [float(31), float(33), uint(36)]
  checkScale(scale, offset)
  return { scale, offset, codes: table((byte) => (byte <= last ? byte : undefined)) }
}

/** The header gives the lowest speed and the step, in tenths of m/s. */
function velocityLevels({ int }: Header): Levels {
  const scale = 10 / int(32)
  checkScale(scale)
  return { scale, offset: 2 - (int(31) / 10) * scale, codes: table((byte) => byte) }
}

/** Classes are numbered 10, 20 and so on. 140 is "unknown", 150 is "range folded". */
function classLevels(): Levels {
  return { scale: 10, offset: 0, codes: table((byte) => (byte === 150 ? RANGE_FOLDED : byte <= 140 && byte % 10 === 0 ? byte : undefined)) }
}

/**
 * Thousands of feet above sea level, in whole steps. The top bit means that the
 * storm went on above the highest beam. 1 is bad data, or a top above 70,000 ft.
 */
function topsLevels({ uint }: Header): Levels {
  const [mask, scale, offset, topped] = [uint(31), uint(32), uint(33), uint(34)]
  checkScale(scale, offset)
  const bit = 128
  return {
    scale: 1, offset: 2, atLeastBit: bit,
    codes: table((byte) => {
      const code = Math.round((byte & mask) / scale - offset) + 2
      return byte < 2 || code < 2 || code >= bit ? undefined : byte & topped ? code | bit : code
    }),
  }
}

/** Steps of 0.01 kg/m2, about as fine as the finest in the file. */
const VIL_SCALE = 100

/** Below a given level the scale is linear, from there on logarithmic. Level 254 means 80 or more, 255 is spare. */
function vilLevels({ uint }: Header): Levels {
  const [scale, offset, logStart, logScale, logOffset] = [shortFloat(uint(31)), shortFloat(uint(32)), uint(33), shortFloat(uint(34)), shortFloat(uint(35))]
  checkScale(scale, offset)
  checkScale(logScale, logOffset)
  return {
    scale: VIL_SCALE, offset: 2,
    codes: table((byte) => {
      if (byte < 2 || byte > 254) return undefined
      const vil = byte < logStart ? (byte - offset) / scale : Math.exp((byte - logOffset) / logScale)
      return vil < 0 ? undefined : Math.min(Math.round(vil * VIL_SCALE) + 2, 0xffff)
    }),
  }
}

/** The document's own 16-bit number: 1 sign bit, 5 exponent bits, 10 fraction bits, with an exponent bias of 16. */
function shortFloat(bits: number): number {
  const sign = bits & 0x8000 ? -1 : 1
  const [exponent, fraction] = [(bits >> 10) & 31, (bits & 1023) / 1024]
  return sign * (exponent === 0 ? 2 * fraction : 2 ** (exponent - 16) * (1 + fraction))
}

/** Hundredths of an inch. 0 means no rain or no data. Codes move up by one, because 1 is a real amount here. */
function rainLevels({ float, uint }: Header): Levels {
  const [scale, offset, last, flags] = [float(31), float(33), uint(36), uint(37)]
  checkScale(scale, offset)
  return { scale: scale * 100, offset: offset + 1, codes: table((byte) => (byte >= Math.max(1, flags) && byte <= last && byte > offset ? byte + 1 : undefined)) }
}

// --- Beams ---

type Beams = Pick<MomentSweep, 'azimuthsDeg' | 'azWidthDeg' | 'gateCount' | 'firstGateKm' | 'gateKm' | 'raw'>

function readRadials(body: Uint8Array, start: number, { gateKm, firstGateKm = gateKm / 2 }: Kind, codes: Uint16Array): Beams {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength)
  let pos = start + RADIAL_PACKET_HEADER_BYTES
  if (pos > body.length) throw new TruncatedFileError('Level 3 data packet is cut off')
  const packet = view.getUint16(start)
  if (packet !== RADIAL_PACKET) throw new Error(`Level 3 packet ${packet} is not supported`)
  const [firstBin, gateCount, radialCount] = [view.getUint16(start + 2), view.getUint16(start + 4), view.getUint16(start + 12)]
  checkCounts(gateCount, radialCount)

  const azimuthsDeg = new Float32Array(radialCount)
  const raw = new Uint16Array(radialCount * gateCount)
  let widthDeg = 0
  for (let i = 0; i < radialCount; i++) {
    const data = pos + RADIAL_HEADER_BYTES
    if (data > body.length) throw new TruncatedFileError(`Level 3 radial ${i} is cut off`)
    const bytes = view.getUint16(pos)
    if (data + bytes > body.length) throw new TruncatedFileError(`Level 3 radial ${i} is cut off`)
    // Angles are in tenths and give the leading edge of the radial.
    widthDeg = view.getUint16(pos + 4) / 10
    azimuthsDeg[i] = (view.getUint16(pos + 2) / 10 + widthDeg / 2) % 360
    const row = i * gateCount
    for (let g = 0, n = Math.min(bytes, gateCount); g < n; g++) raw[row + g] = codes[body[data + g]!]!
    pos = data + bytes + (bytes % 2) // radials start on a halfword
  }
  return { azimuthsDeg, azWidthDeg: widthDeg > 0.75 ? 1 : 0.5, gateCount, firstGateKm: firstBin * gateKm + firstGateKm, gateKm, raw }
}

function checkCounts(gateCount: number, radialCount: number): void {
  if (gateCount > MAX_COUNT || radialCount > MAX_COUNT) throw new Error(`Level 3 product claims ${radialCount} radials of ${gateCount} gates`)
}

/**
 * Rain rate, in the generic format: a stream of 4-byte fields (XDR, RFC 4506).
 * A value of 0 means no rain or nothing seen, and codes move up by one as for the totals.
 */
function readRates(body: Uint8Array, start: number, header: Header): Beams & Pick<MomentSweep, 'scale' | 'offset'> {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength)
  const need = (end: number) => { if (end > body.length) throw new TruncatedFileError('Level 3 rain rate is cut off') }
  need(start + GENERIC_HEADER_BYTES)
  const packet = view.getUint16(start)
  if (packet !== GENERIC_PACKET) throw new Error(`Level 3 packet ${packet} is not supported`)
  need(start + GENERIC_HEADER_BYTES + view.getUint32(start + 4))
  let pos = start + GENERIC_HEADER_BYTES
  const skip = (fields: number) => { pos += 4 * fields }
  const int = () => { need(pos + 4); skip(1); return view.getUint32(pos - 4) }
  const float = () => { need(pos + 4); skip(1); return view.getFloat32(pos - 4) }
  const skipText = () => { const length = int(); pos += Math.ceil(length / 4) * 4 }
  const expect = (wanted: number, what: string) => { const found = int(); if (found !== wanted) throw new Error(`Level 3 rain rate has ${found} for ${what}, not ${wanted}`) }

  skipText() // name
  skipText() // description
  skip(3) // code, type, time
  skipText() // radar
  skip(12) // place, times, angle, scan pattern and spare fields
  expect(0, 'the number of parameters')
  expect(1, 'the number of components')
  skip(2) // a list that is not empty has a word for its address, and so does each component
  expect(1, 'the component type, radial')
  skipText()
  const [gateKm, firstGateKm] = [float() / 1000, float() / 1000]
  expect(0, 'the number of radial parameters')
  const radialCount = int()
  skip(1)

  const scale = header.float(31)
  const offset = header.float(33)
  checkScale(scale, offset)
  checkScale(gateKm, firstGateKm)
  const azimuthsDeg = new Float32Array(radialCount <= MAX_COUNT ? radialCount : 0)
  let [raw, gateCount, widthDeg] = [new Uint16Array(), 0, 1]
  for (let i = 0; i < radialCount; i++) {
    const edge = float()
    skip(1) // elevation
    widthDeg = float()
    azimuthsDeg[i] = (edge + widthDeg / 2) % 360
    const gates = int()
    skipText() // what the values are
    if (i === 0) {
      gateCount = gates
      checkCounts(gateCount, radialCount)
      raw = new Uint16Array(radialCount * gateCount)
    }
    if (gates !== gateCount || int() !== gateCount) throw new Error('Level 3 rain rate has beams of different lengths')
    need(pos + 4 * gateCount)
    for (let g = 0, at = i * gateCount; g < gateCount; g++, pos += 4) {
      const value = (body[pos + 2]! << 8) | body[pos + 3]!
      if (value > offset) raw[at + g] = Math.min(value + 1, 0xffff)
    }
  }
  return { azimuthsDeg, azWidthDeg: widthDeg > 0.75 ? 1 : 0.5, gateCount, firstGateKm, gateKm, raw, scale, offset: offset + 1 }
}
