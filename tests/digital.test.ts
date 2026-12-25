import { describe, expect, it } from 'vitest'
import { TruncatedFileError } from '../src/core/level2/records'
import { decodeDigital } from '../src/core/level3/digital'
import type { MomentSweep } from '../src/core/types'

type Halfwords = Record<number, number>

/** A whole file. Halfword numbers as in the document, from 1. */
function file(code: number, body: Uint8Array | null, halfwords: Halfwords = {}): Uint8Array {
  const data = body ?? new Uint8Array()
  const head = new DataView(new ArrayBuffer(120))
  const set = (halfword: number, value: number) => head.setUint16(2 * (halfword - 1), value & 0xffff)
  head.setUint32(8, 120 + data.length)
  set(16, code)
  set(21, 0x514c) // 2026-12-24
  head.setUint32(42, 72006) // 20:00:06
  if (body) head.setUint32(108, 60)
  for (const [halfword, value] of Object.entries(halfwords)) set(Number(halfword), value)
  return Uint8Array.from([...Buffer.from('SDUS81 KAKQ 242000\r\r\nXXXDOX\r\r\n', 'latin1'), ...new Uint8Array(head.buffer), ...data])
}

const words = (...values: number[]): number[] => values.flatMap((v) => [(v >> 8) & 255, v & 255])
const ints = (...values: number[]): number[] => values.flatMap((v) => [...words(v >>> 16), ...words(v)])
const float = (v: number): [number, number] => {
  const view = new DataView(new ArrayBuffer(4))
  view.setFloat32(0, v)
  return [view.getUint16(0), view.getUint16(2)]
}
const text = (s: string): number[] => {
  const bytes = [...Buffer.from(s, 'latin1')]
  return [...ints(bytes.length), ...bytes, ...Array<number>((4 - (bytes.length % 4)) % 4).fill(0)]
}
const block = (packet: number[]): Uint8Array =>
  Uint8Array.from([...words(-1, 1), ...ints(16 + packet.length), ...words(1, -1), ...ints(packet.length), ...packet])

/** Packet 16. Beams start at 10.0 and 359.8 degrees. */
const radials = (rows: number[][], widthTenths = 10): Uint8Array =>
  block([
    ...words(16, 0, rows[0]!.length, 0, 0, 1000, rows.length),
    ...rows.flatMap((row, i) => [...words(row.length + (row.length % 2), i ? 3598 : 100, widthTenths), ...row, ...(row.length % 2 ? [0] : [])]),
  ])

/** Packet 28, with the words a real rain rate file holds. */
const rates = (rows: number[][]): Uint8Array => {
  const start = [
    ...text('Digital Precipitation Rate (DPR)'), ...text('Data array product output from QPE RATE'), ...ints(176, 1, 0), ...text('KDOX'),
    ...Array<number>(4 * 12).fill(0), ...ints(0, 1, 1, 1), // 12 fields, no parameters, one component
    ...ints(1), ...text('Rate Data array product output'), ...words(...float(250), ...float(125)), ...ints(0, rows.length, rows.length),
  ]
  const beams = rows.flatMap((row, i) => [
    ...words(...float(i ? 359.5 : 10), ...float(0), ...float(1)), ...ints(row.length), ...text('type = ushort; Unit = inches/hour'), ...ints(row.length, ...row),
  ])
  const data = [...start, ...beams]
  return block([...words(28, 0), ...ints(data.length), ...data])
}

const values = ({ raw, scale, offset, atLeastBit = 0 }: MomentSweep) =>
  [...raw].map((code) => (code === 0 ? null : code === 1 ? 'folded' : ((code & ~atLeastBit) - offset) / scale))

const KDP: Halfwords = { 29: 2, 30: 5, 31: 16800, 33: 16940, 36: 243, 37: 2, 50: 73 << 5 } // scale 20, offset 43
const DVL: Halfwords = { 30: 125, 31: 0x59ab, 32: 0x4400, 33: 20, 34: 0x54dc, 35: 0x593e }
const EET: Halfwords = { 30: 125, 31: 127, 32: 1, 33: 2, 34: 128 }

describe('decodeDigital', () => {
  it('reads KDP with its place, angle and time', () => {
    const { sweep, site, code, volumeMs } = decodeDigital(file(163, radials([[0, 1, 2, 63], [43, 243, 244, 0]]), KDP))
    expect({ site, code }).toEqual({ site: 'DOX', code: 163 })
    expect(new Date(volumeMs).toISOString()).toBe('2026-12-24T20:00:06.000Z')
    expect(sweep).toMatchObject({ moment: 'KDP', elevationDeg: 0.5, azWidthDeg: 1, gateCount: 4, gateKm: 0.25, firstGateKm: 0.125 })
    expect(sweep.azimuthsDeg[0]).toBeCloseTo(10.5, 4)
    expect(sweep.azimuthsDeg[1]).toBeCloseTo(0.3, 4)
    expect(values(sweep)).toEqual([null, 'folded', -2.05, 1, 0, 10, null, null]) // 244 is past the last level
  })

  it('says when a tilt was scanned, not only when the scan began', () => {
    const start = (halfwords: Halfwords) => decodeDigital(file(163, radials([[0]]), { ...KDP, ...halfwords })).sweep.startMs
    const scan = Date.UTC(2026, 11, 24, 20, 0, 6)
    expect(start({ 29: 1, 50: 36 << 5 })).toBe(scan) // the first tilt starts the scan
    expect(start({ 29: 2, 50: 73 << 5 })).toBe(scan + 37_000) // KDOX: the sweep began at 37 s
    expect(start({ 29: 4, 50: (157 << 5) | 2 })).toBe(scan) // a repeat carries its own start
  })

  it('turns precipitation class codes into class numbers', () => {
    const { sweep } = decodeDigital(file(177, radials([[0, 10, 60, 120, 140, 150, 160, 33]])))
    expect(values(sweep)).toEqual([null, 1, 6, 12, 14, 'folded', null, null])
    expect(sweep).toMatchObject({ moment: 'CLASS', elevationDeg: 0, gateKm: 0.25 })
    expect(decodeDigital(file(165, radials([[70]]), { 30: 9 })).sweep).toMatchObject({ moment: 'CLASS', elevationDeg: 0.9 })
  })

  it('reads echo tops in thousands of feet, and marks the topped ones', () => {
    const { sweep } = decodeDigital(file(135, radials([[0, 1, 2, 47, 130, 173]]), EET))
    expect(sweep).toMatchObject({ moment: 'TOPS', elevationDeg: 0, gateKm: 1, firstGateKm: 0.5, atLeastBit: 128 })
    expect(values(sweep)).toEqual([null, null, 0, 45, 0, 43]) // code 1 is bad data here, not folded
    expect([...sweep.raw].map((code) => (code & 128) !== 0)).toEqual([false, false, false, false, true, true])
  })

  it('makes the part linear, part logarithmic VIL scale linear', () => {
    const { sweep } = decodeDigital(file(134, radials([[0, 1, 2, 19, 20, 100, 200, 254, 255, 0]]), DVL))
    const [none, bad, zero, last, first, low, high, top, reserved] = values(sweep) as number[]
    expect([none, bad, reserved]).toEqual([null, null, null])
    expect(zero).toBe(0)
    expect(last).toBeCloseTo(17 / 90.66, 1) // (19 - 2) / 90.66
    // The specification: code = 38.8763 ln(VIL) + 83.9028.
    for (const [code, vil] of [[20, first], [100, low], [200, high], [254, top]] as const) {
      expect(Math.abs(vil! - Math.exp((code - 83.9028) / 38.8763))).toBeLessThan(0.01 + 0.002 * vil!)
    }
    expect(sweep).toMatchObject({ moment: 'VIL', elevationDeg: 0, gateKm: 1, firstGateKm: 0 })
  })

  it('reads rain totals in inches, with zero rain as nothing', () => {
    const [[s1, s2], [o1, o2]] = [float(4), float(0.5)] // hundredths of an inch = (code - 0.5) / 4
    const daa = decodeDigital(file(170, radials([[0, 1, 2, 255]]), { 31: s1, 32: s2, 33: o1, 34: o2, 36: 255, 37: 1 }))
    expect(daa.sweep.moment).toBe('RAIN1')
    const [none, one, two, most] = values(daa.sweep) as number[]
    expect(none).toBeNull()
    expect([one, two, most].map((v) => +v!.toFixed(6))).toEqual([0.00125, 0.00375, 0.63625])
    const [q1, q2] = float(0.25)
    const dta = decodeDigital(file(172, radials([[0, 1, 94, 0]]), { 31: q1, 32: q2, 36: 255, 37: 1 }))
    expect(dta.sweep.moment).toBe('RAINT')
    expect(values(dta.sweep).map((v) => (typeof v === 'number' ? +v.toFixed(6) : v))).toEqual([null, 0.04, 3.76, null])
  })

  it('gives an empty sweep when the radar says there was no rain', () => {
    const note = [...words(1, 20, 0, 0), ...Buffer.from('No precipitation', 'latin1')]
    const { sweep } = decodeDigital(file(170, block(note), { 30: 5, 31: 16256, 36: 255, 37: 1 }))
    expect(sweep.azimuthsDeg).toHaveLength(0)
    expect(sweep.raw).toHaveLength(0)
  })

  it('reads rain rates from the generic format', () => {
    const [s1, s2] = float(1000)
    const { sweep } = decodeDigital(file(176, rates([[0, 1, 2470], [65535, 0, 10]]), { 30: 256, 31: s1, 32: s2 }))
    expect(sweep).toMatchObject({ moment: 'RATE', elevationDeg: 0, azWidthDeg: 1, gateCount: 3, gateKm: 0.25, firstGateKm: 0.125 })
    expect([...sweep.azimuthsDeg]).toEqual([10.5, 0])
    expect(values(sweep)).toEqual([null, 0.001, 2.47, 65.534, null, 0.01])
  })

  it('reads the velocity that the radar unwrapped', () => {
    const { sweep } = decodeDigital(file(154, radials([[0, 1, 2, 129], [229, 0, 0, 0]], 5), { 29: 1, 30: 5, 31: -635, 32: 5, 33: 254 }))
    expect(sweep).toMatchObject({ moment: 'CLEAN', azWidthDeg: 0.5 })
    expect(values(sweep)).toEqual([null, 'folded', -63.5, 0, 50, null, null, null])
  })

  it('refuses cut-off files, other products and senseless scales', () => {
    const whole = file(163, radials([[0, 1, 2, 63]]), KDP)
    for (const length of [10, 60, 149, whole.length - 1]) expect(() => decodeDigital(whole.subarray(0, length))).toThrow(TruncatedFileError)
    expect(() => decodeDigital(file(153, radials([[0]])))).toThrow(/153/)
    expect(() => decodeDigital(new Uint8Array(500))).toThrow(/Level 3/)
    expect(() => decodeDigital(file(163, radials([[0]]), { ...KDP, 31: 0 }))).toThrow(/scale/)
    expect(() => decodeDigital(file(163, null, KDP))).toThrow(/no data/)
    const [s1, s2] = float(1000)
    const rate = file(176, rates([[1, 2, 3]]), { 31: s1, 32: s2 })
    const cut = rates([[1, 2, 3]]).subarray(0, -4)
    expect(() => decodeDigital(file(176, cut, { 31: s1, 32: s2 }))).toThrow(TruncatedFileError)
    expect(decodeDigital(rate).sweep.gateCount).toBe(3)
    const long = radials([[1, 2]])
    long[31] = 200 // the beam claims 200 bytes
    expect(() => decodeDigital(file(163, long, KDP))).toThrow(TruncatedFileError)
  })
})
