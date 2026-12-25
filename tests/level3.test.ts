import { describe, expect, it } from 'vitest'
import { TruncatedFileError } from '../src/core/level2/records'
import { decodeRadialProduct } from '../src/core/level3/radial'
import { compareSweeps, compareVelocity, sameSweep, turned } from '../scripts/check-accuracy'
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

describe('compareVelocity', () => {
  /** Hookline's unfolded velocity: steps of 0.01 m/s from -300. */
  const ours = (azimuths: number[], rows: (number | null)[][], over: Partial<MomentSweep> = {}) =>
    sweep(azimuths, rows.map((row) => row.map((ms) => (ms === null ? 0 : Math.round(ms * 100) + 30002))), { moment: 'CLEAN', scale: 100, offset: 30002, ...over })
  /** The radar's own: steps of 0.5 m/s, level 129 is no wind, as in a real N0G. `null` is below threshold, `'folded'` range folded. */
  const theirs = (azimuths: number[], rows: (number | null | 'folded')[][], over: Partial<MomentSweep> = {}) =>
    sweep(azimuths, rows.map((row) => row.map((ms) => (ms === null ? 0 : ms === 'folded' ? 1 : ms * 2 + 129))), { moment: 'CLEAN', scale: 2, offset: 129, ...over })
  const NYQUIST = [26.3]

  it('takes two speeds within 2 m/s for the same wind, and 2.5 m/s not', () => {
    const c = compareVelocity(ours([10], [[10, 11.9, -20.2, 7.5]]), theirs([10], [[10, 10, -22, 10]]), NYQUIST)
    expect(c).toMatchObject({ gates: 4, agree: 3, wrapped: 0, other: 1, atLimit: 0 })
    expect(c.worst).toEqual([{ azimuthDeg: 10, rangeKm: 0.875, level2: 7.5, level3: 10 }])
  })

  it('tells apart what is off by whole wraps, either way and more than one', () => {
    const wrap = 2 * 26.3
    const c = compareVelocity(ours([10], [[10 + wrap, 10 - wrap, 10 + 2 * wrap, 10 + wrap / 2, 10 + wrap + 2.6]]), theirs([10], [[10, 10, 10, 10, 10]]), NYQUIST)
    expect(c).toMatchObject({ gates: 5, agree: 0, wrapped: 3, other: 2 })
    expect(c.worst[0]).toMatchObject({ level3: 10 })
    expect(c.worst[0]!.level2).toBeCloseTo(10 + 2 * wrap, 2) // Largest first.
  })

  it('goes by the speed limit of each beam, which changes within a sweep', () => {
    const level2 = ours([10, 20], [[10 + 2 * 8], [10 + 2 * 8]])
    const level3 = theirs([10, 20], [[10], [10]])
    expect(compareVelocity(level2, level3, [8, 26.3])).toMatchObject({ gates: 2, wrapped: 1, other: 1 })
    // Without limits nothing can be called a wrap.
    expect(compareVelocity(level2, level3, undefined)).toMatchObject({ gates: 2, wrapped: 0, other: 2 })
  })

  it('leaves out gates that only one of them has, and counts them', () => {
    const c = compareVelocity(ours([10, 50], [[10, null, 10, null], [5, 5, 5, 5]]), theirs([10], [[10, 10, null, 'folded']]), NYQUIST)
    expect(c).toMatchObject({ gates: 1, agree: 1, onlyLevel2: 5, onlyLevel3: 1, other: 0 })
  })

  it('leaves out gates where the radar\'s own product is at its limit, and counts them', () => {
    // 63 m/s is its highest step and -63.5 its lowest. The wind may be faster than it can say.
    const c = compareVelocity(ours([10], [[75, 63, -80, 62.5, -63]]), theirs([10], [[63, 63, -63.5, 62.5, -63]]), NYQUIST)
    expect(c).toMatchObject({ gates: 2, agree: 2, atLimit: 3, wrapped: 0, other: 0 })
  })

  it('lines gates up by range and beams by angle, as for reflectivity', () => {
    const level2 = ours([359.9, 0.4], [[10, 20], [30, 40]], { firstGateKm: 0.375 })
    const level3 = theirs([0.38, 359.92], [[null, 30, 40], [null, 10, 20]])
    expect(compareVelocity(level2, level3, [26.3, 26.3])).toMatchObject({ gates: 4, agree: 4, onlyLevel2: 0, onlyLevel3: 0 })
  })

  it('fails for the same sweep turned a quarter circle', () => {
    const azimuths = Array.from({ length: 360 }, (_, i) => i + 0.5)
    // Wind from the west: toward the radar on one side and away on the other.
    const wind = azimuths.map((azimuth) => [Math.round(40 * Math.cos(((azimuth - 90) * Math.PI) / 180))])
    const limits = azimuths.map(() => 26.3)
    const [level2, level3] = [ours(azimuths, wind, { azWidthDeg: 1 }), theirs(azimuths, wind, { azWidthDeg: 1 })]
    expect(compareVelocity(level2, level3, limits)).toMatchObject({ gates: 360, agree: 360 })
    const wrong = compareVelocity(turned(level2), level3, limits)
    expect(wrong.gates).toBe(360)
    expect(wrong.agree).toBeLessThan(20)
    expect(turned(level2).raw).toBe(level2.raw) // The data itself is not touched.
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

  it('finds the velocity sweep that a velocity product was made from', () => {
    const vel = (seconds: number, elevationDeg: number) => ref(seconds, elevationDeg, { moment: 'VEL' })
    const [first, repeat, higher] = [vel(1017, 0.53), vel(1135.2, 0.53), vel(1050, 0.92)]
    const v = volume(ref(1000.6, 0.53), first, ref(1034, 0.92), higher, ref(1118.7, 0.53), repeat)
    expect(sameSweep(v, made(1000, 33), 'VEL')).toBe(first)
    expect(sameSweep(v, made(1119, 152), 'VEL')).toBe(repeat)
    expect(sameSweep(v, { endS: 66, sweep: { startMs: 1_000_000, elevationDeg: 0.9 } }, 'VEL')).toBe(higher)
    expect(sameSweep(v, made(1000, 16), 'VEL')).toBeNull() // No velocity sweep had begun by then.
    expect(sameSweep(volume(ref(1000.6, 0.53)), made(1000, 33), 'VEL')).toBeNull()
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
