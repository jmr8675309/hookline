/**
 * Level 3 digital reflectivity by radial (product 153, `N0B`). Layout from the
 * NWS WSR-88D interface control document for RPG to class 1 users (2620001).
 * All fields are big-endian; the document numbers header fields as halfwords
 * from 1. We use this product to check our own Level 2 decoding.
 */
import { TruncatedFileError, ascii, inflateRecord, nexradTimeMs } from '../level2/records'
import type { MomentSweep } from '../types'

const TEXT_HEADER = /^[A-Z]{4}\d{2} [A-Z]{4} \d{6}\r\r\n[A-Z0-9]{3}([A-Z0-9]{3})\r\r\n$/
const TEXT_HEADER_BYTES = 30
/** Message header and product description, 60 halfwords in all. */
const HEADER_BYTES = 120
const SYMBOLOGY_HEADER_BYTES = 16
const PACKET_HEADER_BYTES = 14
const RADIAL_HEADER_BYTES = 6
const DIGITAL_RADIAL_PACKET = 16
/** Super resolution reflectivity: 0.25 km gates. */
const PRODUCT = 153
const GATE_KM = 0.25

export interface RadialProduct {
  /** Three letters, as in the file: `TLX` for KTLX. */
  site: string
  /**
   * `elevationDeg` is the nominal angle. `startMs` is when the scan began or,
   * for a repeated low sweep, when that repeat began. The sweep itself can start
   * later: some radars scan a lower angle first. Use `endS` to identify it.
   */
  sweep: MomentSweep
  /** When this sweep ended, in whole seconds from the start of the scan. */
  endS: number
}

export function decodeRadialProduct(file: Uint8Array): RadialProduct {
  if (file.length < TEXT_HEADER_BYTES) throw new TruncatedFileError('Level 3 text header is cut off')
  const site = TEXT_HEADER.exec(ascii(file, 0, TEXT_HEADER_BYTES))?.[1]
  if (site === undefined) throw new Error('Not a Level 3 product: the text header is missing')

  const message = file.subarray(TEXT_HEADER_BYTES)
  if (message.length < HEADER_BYTES) throw new TruncatedFileError('Level 3 header is cut off')
  const header = new DataView(message.buffer, message.byteOffset, HEADER_BYTES)
  const at = (halfword: number): number => 2 * (halfword - 1)
  const length = header.getUint32(at(5))
  if (message.length < length) {
    throw new TruncatedFileError(`Level 3 message needs ${length} bytes, file has ${message.length}`)
  }
  const code = header.getUint16(at(16))
  if (code !== PRODUCT) throw new Error(`Level 3 product ${code} is not supported, only ${PRODUCT}`)

  // Everything after the header is one bzip2 stream when halfword 51 is 1.
  let body = message.subarray(HEADER_BYTES, length)
  if (header.getUint16(at(51)) === 1) {
    body = inflateRecord(body)
    const expected = header.getUint32(at(52))
    if (body.length !== expected) {
      throw new TruncatedFileError(`Level 3 data inflated to ${body.length} bytes, not ${expected}`)
    }
  }
  const symbology = header.getUint32(at(55)) * 2 - HEADER_BYTES
  if (symbology < 0) throw new Error('Level 3 product has no radial data')

  // Thresholds are in tenths: code 2 is the minimum and each code adds one step.
  const minimum = header.getInt16(at(31)) / 10
  const step = header.getInt16(at(32))
  if (step <= 0) throw new Error(`Level 3 product has a data step of ${step}`)
  const scale = 10 / step
  return {
    site,
    // The low 5 bits count repeats. Meaning confirmed against Level 2 sweep times.
    endS: header.getUint16(at(50)) >> 5,
    sweep: {
      moment: 'REF',
      elevationDeg: header.getInt16(at(30)) / 10,
      startMs: nexradTimeMs(header.getUint16(at(21)), header.getUint32(at(22)) * 1000),
      gateKm: GATE_KM,
      scale,
      offset: 2 - minimum * scale,
      ...readPacket(body, symbology + SYMBOLOGY_HEADER_BYTES),
    },
  }
}

function readPacket(
  body: Uint8Array,
  start: number,
): Pick<MomentSweep, 'azimuthsDeg' | 'azWidthDeg' | 'gateCount' | 'firstGateKm' | 'raw'> {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength)
  let pos = start + PACKET_HEADER_BYTES
  if (pos > body.length) throw new TruncatedFileError('Level 3 data packet is cut off')
  const packet = view.getUint16(start)
  if (packet !== DIGITAL_RADIAL_PACKET) throw new Error(`Level 3 packet ${packet} is not supported`)
  const firstBin = view.getUint16(start + 2)
  const gateCount = view.getUint16(start + 4)
  const radialCount = view.getUint16(start + 12)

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
    raw.set(body.subarray(data, data + Math.min(bytes, gateCount)), i * gateCount)
    pos = data + bytes + (bytes % 2) // radials start on a halfword
  }
  return {
    azimuthsDeg,
    azWidthDeg: widthDeg > 0.75 ? 1 : 0.5,
    gateCount,
    firstGateKm: (firstBin + 0.5) * GATE_KM, // to the gate's centre, as in Level 2
    raw,
  }
}
