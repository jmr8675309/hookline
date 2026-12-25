import { describe, expect, it } from 'vitest'
import { TruncatedFileError } from '../src/core/level2/records'
import { decodeRadialProduct } from '../src/core/level3/radial'
import { compareSweeps, sameSweep } from '../scripts/check-accuracy'
import type { MomentSweep, Volume } from '../src/core/types'

const TEXT_HEADER = 'SDUS54 KOUN 241950\r\r\nN0BTLX\r\r\n'

/** Two radials of four bins: start angles 1.0 and 102.0 degrees, each 0.5 wide. */
const SYMBOLOGY = Uint8Array.from(
  Buffer.from(
    'ffff000100000032' + '0001ffff00000022' + // block header, layer header
      '0010000000040000000003e80002' + // packet 16: first bin 0, 4 bins, 2 radials
      '0004000a0005' + '00016a42' +
      '000403fc0005' + '426a0100',
    'hex',
  ),
)
/** The same bytes through `bzip2 -9`. */
const SYMBOLOGY_BZ2 = 'QlpoOTFBWSZTWdlGJdEAABl9Af4QQAAQABAAEAAAEABAAASgADFMAACVMmjI0yMg9tkFftMR6bmtkpaAyYBZjVlC7+LuSKcKEhsoxLog'

/** Message header plus product description, with the values seen in a real KTLX product. */
function product(body: Uint8Array, compressed: boolean, edit: (set: (halfword: number, value: number) => void) => void = () => {}) {
  const head = new DataView(new ArrayBuffer(120))
  const set = (halfword: number, value: number) => head.setUint16(2 * (halfword - 1), value & 0xffff)
  set(1, 153)
  head.setUint32(8, 120 + body.length)
  set(9, 3)
  set(10, -1)
  set(16, 153)
  set(18, 35)
  set(21, 0x514c) // 2026-12-24
  head.setUint32(42, 71422) // 19:50:22
  set(30, 5) // 0.5 degrees
  set(31, -320)
  set(32, 5)
  set(33, 254)
  set(50, 2272) // 71 s in the upper 11 bits
  set(51, compressed ? 1 : 0)
  head.setUint32(102, SYMBOLOGY.length)
  head.setUint32(108, 60)
  edit(set)
  return Uint8Array.from([...Buffer.from(TEXT_HEADER, 'latin1'), ...new Uint8Array(head.buffer), ...body])
}

describe('decodeRadialProduct', () => {
  it('reads site, times, elevation and gate layout', () => {
    const { site, sweep, endS } = decodeRadialProduct(product(SYMBOLOGY, false))
    expect(site).toBe('TLX')
    expect(endS).toBe(71)
    expect(new Date(sweep.startMs).toISOString()).toBe('2026-12-24T19:50:22.000Z')
    expect(sweep).toMatchObject({ moment: 'REF', elevationDeg: 0.5, azWidthDeg: 0.5, gateCount: 4, gateKm: 0.25 })
    expect(sweep.firstGateKm).toBe(0.125) // centre of the bin that starts at the radar
  })

  it('leaves the repeat number in the low 5 bits out of the end time', () => {
    const file = product(SYMBOLOGY, false, (set) => set(50, 4290)) // KMHX, first repeat
    expect(decodeRadialProduct(file).endS).toBe(134)
  })

  it('gives radial centres and keeps raw codes, including 0 and 1', () => {
    const { sweep } = decodeRadialProduct(product(SYMBOLOGY, false))
    expect(sweep.azimuthsDeg[0]).toBeCloseTo(1.25, 4)
    expect(sweep.azimuthsDeg[1]).toBeCloseTo(102.25, 4)
    expect([...sweep.raw]).toEqual([0, 1, 106, 66, 66, 106, 1, 0])
  })

  it('takes scale and offset from the product thresholds: code 106 is 20 dBZ, 2 is -32', () => {
    const { sweep } = decodeRadialProduct(product(SYMBOLOGY, false))
    expect((106 - sweep.offset) / sweep.scale).toBe(20)
    expect((2 - sweep.offset) / sweep.scale).toBe(-32)
  })

  it('reads a compressed product the same way', () => {
    const plain = decodeRadialProduct(product(SYMBOLOGY, false))
    const packed = decodeRadialProduct(product(Uint8Array.from(Buffer.from(SYMBOLOGY_BZ2, 'base64')), true))
    expect(packed).toEqual(plain)
    expect([...packed.sweep.raw]).toEqual([0, 1, 106, 66, 66, 106, 1, 0])
  })

  it('refuses cut-off files, other products and other files', () => {
    const file = product(SYMBOLOGY, false)
    for (const length of [10, 60, 149, file.length - 1]) {
      expect(() => decodeRadialProduct(file.subarray(0, length))).toThrow(TruncatedFileError)
    }
    expect(() => decodeRadialProduct(product(SYMBOLOGY, false, (set) => set(16, 154)))).toThrow(/154/)
    expect(() => decodeRadialProduct(new Uint8Array(500))).toThrow(/Level 3/)
  })

  it('refuses a radial that runs past the end of its data', () => {
    const body = SYMBOLOGY.slice()
    body[31] = 200 // the first radial claims 200 bytes
    expect(() => decodeRadialProduct(product(body, false))).toThrow(TruncatedFileError)
  })
})

const at = (dbz: number) => dbz * 2 + 66

/** Reflectivity sweep at scale 2, offset 66. `rows` are raw codes. */
function sweep(azimuths: number[], rows: number[][], over: Partial<MomentSweep> = {}): MomentSweep {
  return {
    moment: 'REF', elevationDeg: 0.5, startMs: 0, azimuthsDeg: Float32Array.from(azimuths), azWidthDeg: 0.5,
    gateCount: rows[0]!.length, firstGateKm: 0.125, gateKm: 0.25, scale: 2, offset: 66,
    raw: Uint16Array.from(rows.flat()), ...over,
  }
}

describe('compareSweeps', () => {
  it('lines gates up by range and radials by angle, in any order and across north', () => {
    const level2 = sweep([359.9, 0.4], [[at(20), at(30)], [at(40), at(50)]], { firstGateKm: 0.375 })
    const level3 = sweep([0.38, 359.92], [[0, at(40), at(50)], [0, at(20), at(30)]])
    expect(compareSweeps(level2, level3)).toMatchObject({ gates: 4, agree: 4, onlyLevel2: 0, onlyLevel3: 0 })
  })

  it('accepts 1 dB, rejects 1.5 dB and lists the worst first', () => {
    const level2 = sweep([10], [[at(20), at(20), at(20)]])
    const level3 = sweep([10], [[at(21), at(21.5), at(35)]])
    const result = compareSweeps(level2, level3)
    expect(result).toMatchObject({ gates: 3, agree: 1, largestDb: 15 })
    expect(result.worst.map((w) => [w.level2, w.level3])).toEqual([[20, 35], [20, 21.5]])
    expect(result.worst[0]).toMatchObject({ azimuthDeg: 10, rangeKm: 0.625 })
  })

  it('counts a gate if either source reaches 10 dBZ, and one missing side as disagreement', () => {
    const level2 = sweep([10], [[at(9.5), at(10), 0, 1, at(5)]])
    const level3 = sweep([10], [[at(10), 0, at(30), at(30), at(5)]])
    expect(compareSweeps(level2, level3)).toMatchObject({ gates: 4, agree: 1, onlyLevel2: 1, onlyLevel3: 2 })
  })

  it('counts echoes in radials that have no partner', () => {
    const level2 = sweep([10, 50], [[at(20)], [at(20)]])
    const level3 = sweep([10, 90], [[at(20)], [at(20)]])
    expect(compareSweeps(level2, level3)).toMatchObject({ gates: 3, agree: 1, onlyLevel2: 1, onlyLevel3: 1 })
  })
})

describe('sameSweep', () => {
  const ref = (seconds: number, elevationDeg: number, over: Partial<MomentSweep> = {}) =>
    sweep([10], [[0]], { startMs: seconds * 1000, elevationDeg, ...over })
  const volume = (...sweeps: MomentSweep[]): Volume => ({ site: 'KTLX', startMs: sweeps[0]!.startMs, finished: true, sweeps })
  /** `startS` and `endS` as in a product header, for a scan that starts at 1000 s. */
  const made = (startS: number, endS: number) => ({ site: 'TLX', endS, sweep: ref(startS, 0.5) })

  it('picks the repeat that the product was made from, not the newest', () => {
    const [first, repeat] = [ref(1000.6, 0.53), ref(1118.7, 0.53)]
    const v = volume(first, ref(1017, 0.53), ref(1118.7, 0.53, { moment: 'ZDR' }), repeat, ref(1135.2, 0.53), ref(1242.2, 0.53))
    expect(sameSweep(v, made(1119, 134))).toBe(repeat)
    expect(sameSweep(v, made(1000, 16))).toBe(first)
  })

  it('finds the 0.5 degree sweep when the scan starts lower (KDOX, 2026-12-24 20:05)', () => {
    const wanted = ref(1042.1, 0.439)
    const v = volume(ref(1000.5, 0.264), ref(1017.4, 0.264), wanted, ref(1059.6, 0.439), ref(1084.5, 0.835))
    expect(sameSweep(v, made(1000, 58))).toBe(wanted)
  })

  it('returns null for another scan or another angle', () => {
    const v = volume(ref(1000.6, 0.53), ref(1030, 0.92), ref(1060, 1.3))
    expect(sameSweep(v, made(1000, 16))).not.toBeNull()
    expect(sameSweep(v, made(640, 16))).toBeNull()
    expect(sameSweep(v, made(1360, 16))).toBeNull()
    expect(sameSweep(v, made(1000, 45))).toBeNull()
  })
})

describe('decodeRadialProduct guards', () => {
  const tweak = (at: number, value: number) => { const b = Uint8Array.from(SYMBOLOGY); new DataView(b.buffer).setUint16(at, value); return b }
  it('counts the first bin, reads 1 degree beams and wraps past north', () => {
    expect(decodeRadialProduct(product(tweak(18, 4), false)).sweep.firstGateKm).toBe(1.125)
    expect(decodeRadialProduct(product(tweak(34, 10), false)).sweep.azWidthDeg).toBe(0.5) // the last beam decides
    expect(decodeRadialProduct(product(tweak(44, 10), false)).sweep.azWidthDeg).toBe(1)
    expect(decodeRadialProduct(product(tweak(32, 3599), false)).sweep.azimuthsDeg[0]).toBeCloseTo(0.15, 3)
  })
  it('refuses a zero data step, missing data and radials that run past the end', () => {
    expect(() => decodeRadialProduct(product(SYMBOLOGY, false, (set) => set(32, 0)))).toThrow(/step/)
    expect(() => decodeRadialProduct(product(SYMBOLOGY, false, (set) => { set(55, 0); set(56, 0) }))).toThrow(/no radial data/)
    expect(() => decodeRadialProduct(product(tweak(40, 400), false))).toThrow(TruncatedFileError)
  })
})
