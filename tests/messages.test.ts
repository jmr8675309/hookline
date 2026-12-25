import { describe, expect, it } from 'vitest'
import { decodeCuts, decodeInflated, decodeVolume } from '../src/core/level2/messages'
import { TruncatedFileError } from '../src/core/level2/records'
import { ascii, join, otherFrame, planFrame, radial, type Block, type Radial } from './level2-made'

const ref = (gates: number[], more: Partial<Block> = {}): Block => ({ name: 'REF', gates, ...more })
const decode = (...messages: Uint8Array[]) => decodeInflated('KTLX', 0, [join(...messages)])

describe('decodeInflated', () => {
  it('decodes a radial: raw 106 at scale 2, offset 66 is 20.0 dBZ', () => {
    const v = decode(radial({ azimuth: 123.25, blocks: [ref([106, 2])] }))
    expect(v.sweeps).toHaveLength(1)
    const s = v.sweeps[0]!
    expect(s.moment).toBe('REF')
    expect((s.raw[0]! - s.offset) / s.scale).toBe(20)
    expect(s.gateCount).toBe(2)
    expect(s.firstGateKm).toBe(2.125)
    expect(s.gateKm).toBe(0.25)
    expect([...s.azimuthsDeg]).toEqual([123.25])
    expect(s.elevationDeg).toBe(0.5)
    expect(new Date(s.startMs).toISOString()).toBe('2026-12-24T19:50:22.375Z')
  })

  it('keeps raw 0 and raw 1 as codes', () => {
    const v = decode(radial({ blocks: [ref([0, 1, 106])] }))
    expect(v.sweeps[0]!.raw).toEqual(Uint16Array.of(0, 1, 106))
  })

  it('decodes 16-bit moments', () => {
    const phi: Block = { name: 'PHI', gates: [0, 1, 258, 1023], wordSize: 16, scale: 2.8361, offset: 2 }
    const s = decode(radial({ blocks: [phi] })).sweeps[0]!
    expect(s.moment).toBe('PHI')
    expect(s.raw).toEqual(Uint16Array.of(0, 1, 258, 1023))
    expect(s.scale).toBeCloseTo(2.8361, 4)
  })

  it('names all six moments and ignores blocks it does not know', () => {
    const names = ['REF', 'VEL', 'SW', 'ZDR', 'PHI', 'RHO', 'CFP']
    const v = decode(radial({ blocks: names.map((name) => ({ name, gates: [5, 6] })) }))
    expect(v.sweeps.map((s) => s.moment)).toEqual(['REF', 'VEL', 'SW', 'ZDR', 'PHI', 'RHO'])
  })

  it('leaves a missing moment out instead of filling it with zeros', () => {
    const v = decode(
      radial({ azimuth: 0, blocks: [ref([50, 51]), { name: 'VEL', gates: [90, 91] }] }),
      radial({ azimuth: 1, blocks: [ref([52, 53])] }),
    )
    expect(v.sweeps.map((s) => s.moment)).toEqual(['REF', 'VEL'])
    const [r, vel] = v.sweeps
    expect([...r!.azimuthsDeg]).toEqual([0, 1])
    expect([...r!.raw]).toEqual([50, 51, 52, 53])
    // The second radial had no velocity: no row for it at all.
    expect([...vel!.azimuthsDeg]).toEqual([0])
    expect([...vel!.raw]).toEqual([90, 91])
  })

  it('keeps beams that were blanked and hold no gates in the circle they belong to', () => {
    const blank = ref([], { firstGateM: 0 })
    const v = decode(radial({ azimuth: 0, blocks: [blank] }), radial({ azimuth: 1, blocks: [ref([52, 53])] }), radial({ azimuth: 2, blocks: [blank] }))
    expect(v.sweeps).toHaveLength(1)
    expect(v.sweeps[0]).toMatchObject({ gateCount: 2, firstGateKm: 2.125 })
    expect([...v.sweeps[0]!.azimuthsDeg]).toEqual([0, 1, 2])
    expect([...v.sweeps[0]!.raw]).toEqual([0, 0, 52, 53, 0, 0])
  })

  it('splits sweeps by elevation number even when the angle repeats', () => {
    const v = decode(
      radial({ elevationNumber: 1, ms: 1_000, blocks: [ref([10])] }),
      radial({ elevationNumber: 1, ms: 2_000, azimuth: 1, blocks: [ref([11])] }),
      radial({ elevationNumber: 7, ms: 90_000, blocks: [ref([20])] }),
    )
    expect(v.sweeps.map((s) => [...s.raw])).toEqual([[10, 11], [20]])
    expect(v.sweeps[1]!.startMs - v.sweeps[0]!.startMs).toBe(89_000)
  })

  it('joins a sweep that continues in the next record', () => {
    const v = decodeInflated('KTLX', 0, [
      radial({ azimuth: 0, blocks: [ref([10])] }),
      radial({ azimuth: 1, blocks: [ref([11])] }),
    ])
    expect(v.sweeps.map((s) => [...s.raw])).toEqual([[10, 11]])
  })

  it('uses the middle elevation, so a still-moving antenna does not skew the tilt', () => {
    const angles = [0.9, 0.5, 0.5, 0.48, 0.5]
    const v = decode(...angles.map((elevation) => radial({ elevation, blocks: [ref([10])] })))
    expect(v.sweeps[0]!.elevationDeg).toBeCloseTo(0.5, 6)
  })

  it('reads the radial width', () => {
    const width = (spacing: 1 | 2) => decode(radial({ spacing, blocks: [ref([10])] })).sweeps[0]!.azWidthDeg
    expect(width(1)).toBe(0.5)
    expect(width(2)).toBe(1)
  })

  it('pads a shorter radial with below-threshold gates', () => {
    const v = decode(
      radial({ azimuth: 0, blocks: [ref([10])] }),
      radial({ azimuth: 1, blocks: [ref([11, 12, 13])] }),
    )
    expect(v.sweeps[0]!.gateCount).toBe(3)
    expect([...v.sweeps[0]!.raw]).toEqual([10, 0, 0, 11, 12, 13])
  })

  it('never mixes radials whose raw codes mean different values', () => {
    const v = decode(
      radial({ azimuth: 0, blocks: [ref([10])] }),
      radial({ azimuth: 1, blocks: [ref([10], { scale: 4 })] }),
    )
    expect(v.sweeps.map((s) => s.scale)).toEqual([2, 4])
  })

  it('steps over other message types in 2432-byte frames', () => {
    const v = decode(
      otherFrame(0, 0),
      otherFrame(5, 200),
      radial({ blocks: [ref([10])] }),
      otherFrame(2, 60),
      radial({ azimuth: 1, blocks: [ref([11])] }),
    )
    expect([...v.sweeps[0]!.raw]).toEqual([10, 11])
  })

  it('throws TruncatedFileError when a radial or a moment is cut off', () => {
    const whole = radial({ blocks: [ref([10, 11, 12, 13])] })
    expect(() => decode(whole.subarray(0, whole.length - 2))).toThrow(TruncatedFileError)
    const lying = whole.slice()
    // The gate count now claims more data than the message holds.
    const gatesAt = lying.length - 4 - 28 + 8
    new DataView(lying.buffer).setUint16(gatesAt, 1000)
    expect(() => decode(lying)).toThrow(TruncatedFileError)
  })

  it('throws when there are no radials, so an empty scan never replaces a good one', () => {
    expect(() => decode(otherFrame(2, 60))).toThrow(/no radials/i)
    expect(() => decodeInflated('KTLX', 0, [])).toThrow(/no radials/i)
  })
})

describe('decodeVolume', () => {
  // `bzip2 -9` of: otherFrame(2, 60), radial(azimuth 0, REF 106 0 1), radial(azimuth 0.5, REF 107 108 109)
  const packed = new Uint8Array(Buffer.from('QlpoOTFBWSZTWTMuJ/0AAF5/0/1wAACEQAAE9w61QAAeAgAEAACAIAAAAQAYIACAFUjUo/VAxMR6mE0ep5TeoMMjTTTIwmRgmgMb12yMdTO0rIjybm1IYUNGVkkYqG2VYjTmrv3VRqUXpZmrMqvBQjzfLH6wcGTosyyU/ks3VmwaPV6OSr/6/HJddfBFu0HOYhEqQdxdyRThQkDMuJ/0', 'base64'))

  it('goes from file bytes to sweeps', () => {
    const header = new Uint8Array(24)
    header.set(ascii('AR2V0006.001'), 0)
    header.set([0x00, 0x00, 0x51, 0x4c, 0x04, 0x41, 0xd1, 0xa7], 12)
    header.set(ascii('KTLX'), 20)
    const size = new Uint8Array(4)
    new DataView(size.buffer).setInt32(0, -packed.length)

    const v = decodeVolume(join(header, size, packed))
    expect(v.site).toBe('KTLX')
    expect(new Date(v.startMs).toISOString()).toBe('2026-12-24T19:50:22.375Z')
    expect(v.sweeps).toHaveLength(1)
    expect([...v.sweeps[0]!.azimuthsDeg]).toEqual([0, 0.5])
    expect([...v.sweeps[0]!.raw]).toEqual([106, 0, 1, 107, 108, 109])
  })
})

const patched = (message: Uint8Array, change: (body: DataView) => void) => {
  const out = Uint8Array.from(message)
  change(new DataView(out.buffer, 28))
  return out
}

describe('planned angles', () => {
  it('gives each sweep the planned angle for its elevation number', () => {
    const v = decode(
      planFrame([0.31, 0.48, -0.2]),
      radial({ elevationNumber: 1, elevation: 0.35, blocks: [ref([9])] }),
      radial({ elevationNumber: 2, elevation: 0.44, blocks: [ref([9])] }),
      radial({ elevationNumber: 3, elevation: -0.19, blocks: [ref([9])] }),
    )
    expect(v.sweeps.map((s) => s.plannedDeg!.toFixed(2))).toEqual(['0.31', '0.48', '-0.20'])
    expect(v.sweeps[0]!.elevationDeg).toBeCloseTo(0.35, 5)
  })
  it('leaves the planned angle out when there is no table, no entry, or a nonsense table', () => {
    const one = radial({ elevationNumber: 4, blocks: [ref([9])] })
    for (const v of [decode(one), decode(planFrame([0.5]), one), decode(planFrame([0.5], 60_000), one)]) {
      expect(v.sweeps[0]).not.toHaveProperty('plannedDeg')
    }
  })
})

describe('guards', () => {
  it.each([
    ['offset', { offset: 64 }, {}],
    ['first gate', { firstGateM: 125 }, {}],
    ['gate spacing', { gateM: 1000 }, {}],
    ['beam width', {}, { spacing: 2 as const }],
  ])('never mixes radials with a different %s', (_name, block, more) => {
    const v = decode(radial({ blocks: [ref([10])] }), radial({ blocks: [ref([20], block)], ...more }))
    expect(v.sweeps.map((s) => [...s.raw])).toEqual([[10], [20]])
  })
  it('refuses compressed radials, unknown word sizes and a zero or invalid scale', () => {
    const good = radial({ blocks: [ref([10])] })
    expect(() => decode(patched(good, (b) => b.setUint8(16, 1)))).toThrow(/Compressed/)
    expect(() => decode(patched(good, (b) => b.setUint8(b.getUint32(36) + 19, 12)))).toThrow(/word size/)
    for (const scale of [0, NaN, Infinity]) expect(() => decode(radial({ blocks: [ref([10], { scale })] }))).toThrow(/scale/)
  })
  it('skips unused block pointers and refuses ones that point outside', () => {
    const good = radial({ blocks: [ref([10])] })
    expect(decode(patched(good, (b) => b.setUint32(32, 0))).sweeps).toHaveLength(1)
    expect(() => decode(patched(good, (b) => b.setUint32(36, 60_000)))).toThrow(TruncatedFileError)
    expect(() => decode(patched(good, (b) => b.setUint16(30, 5000)))).toThrow(TruncatedFileError)
  })
  it('refuses a radial too small to hold its own header', () => {
    const tiny = radial({ blocks: [ref([10])] })
    new DataView(tiny.buffer).setUint16(12, 10)
    expect(() => decode(tiny)).toThrow(TruncatedFileError)
  })
  it('takes the day from the radial, for scans that cross midnight', () => {
    const v = decode(radial({ day: 20_813, ms: 1000, blocks: [ref([10])] }))
    expect(new Date(v.sweeps[0]!.startMs).toISOString()).toBe('2026-12-25T00:00:01.000Z')
  })
  it('uses the radials when the file header has a damaged time', () => {
    const at = Date.UTC(2026, 11, 24, 19, 50, 22, 375)
    const one = radial({ blocks: [ref([10])] })
    expect(decodeInflated('KTLX', 0, [one]).startMs).toBe(at)
    expect(decodeInflated('KTLX', at - 60_000, [one]).startMs).toBe(at - 60_000)
  })
})

describe('antenna height', () => {
  const withHeights = (siteM: number, feedhornM: number) =>
    patched(radial({ blocks: [ref([10])] }), (b) => {
      const vol = b.getUint32(32)
      b.setInt16(vol + 16, siteM)
      b.setUint16(vol + 18, feedhornM)
    })
  it('adds the tower to the ground height', () => {
    expect(decode(withHeights(1675, 34)).antennaM).toBe(1709)
    expect(decode(withHeights(-5, 20)).antennaM).toBe(15)
  })
  it('is not doubled for airport radars, which give the whole height twice', () => {
    const airport = (m: number) => patched(withHeights(m, m), (b) => b.setUint8(0, 'T'.charCodeAt(0)))
    expect(decode(airport(51)).antennaM).toBe(51)
    expect(decode(airport(1737)).antennaM).toBe(1737)
    expect(decode(withHeights(20, 20)).antennaM).toBe(40) // An ordinary tower as high as its hill.
  })
  it('is left out when the block has no believable tower height', () => {
    for (const feedhorn of [0, 5000]) expect(decode(withHeights(300, feedhorn))).not.toHaveProperty('antennaM')
  })
})

describe('whether the radar finished the scan', () => {
  it('is told by the end-of-scan mark, not by how many tilts there are', () => {
    const finished = decode(radial({ blocks: [ref([10])] }), radial({ azimuth: 1, status: 4, blocks: [ref([10])] }))
    expect(finished.finished).toBe(true)
    for (const status of [0, 1, 2, 3, 5]) expect(decode(radial({ status, blocks: [ref([10])] })).finished).toBe(false)
  })
})

describe('a scan plan that does not match the dish', () => {
  it('is not used for that sweep', () => {
    const at = (elevation: number) => decode(planFrame([0.5]), radial({ elevation, blocks: [ref([10])] })).sweeps[0]!
    expect(at(0.55).plannedDeg).toBeCloseTo(0.5, 1)
    expect(at(2.4)).not.toHaveProperty('plannedDeg')
  })
})

describe('one file with parts of different scans', () => {
  const beam = (r: Radial) => radial({ blocks: [ref([10])], ...r })
  it('does not count as a finished scan, although it ends with the mark', () => {
    const late = decode(beam({ ms: 1_000 }), beam({ ms: 32_000, azimuth: 1, status: 4 }))
    expect(late.finished).toBe(false)
    const back = decode(beam({ ms: 1_000, elevationNumber: 3 }), beam({ ms: 2_000, elevationNumber: 1, status: 4 }))
    expect(back.finished).toBe(false)
    const twice = decode(beam({ ms: 1_000, status: 4 }), beam({ ms: 2_000, azimuth: 1 }))
    expect(twice.finished).toBe(false)
  })
  it('allows the short pauses of a normal scan, also across midnight', () => {
    expect(decode(beam({ ms: 1_000 }), beam({ ms: 11_000, elevationNumber: 2, status: 4 })).finished).toBe(true)
    expect(decode(beam({ day: 20_812, ms: 86_399_900 }), beam({ day: 20_813, ms: 100, azimuth: 1, status: 4 })).finished).toBe(true)
  })
})

describe('the turns of the dish', () => {
  const beam = (elevationNumber: number, gate: number, more: Radial = {}) => radial({ elevationNumber, elevation: elevationNumber / 2, blocks: [ref([gate]), { name: 'VEL', gates: [gate + 1] }], ...more })
  // Three records. The second holds the end of the first turn and the start of the next.
  const records = [join(planFrame([0.5, 1, 1.5]), beam(1, 10)), join(beam(1, 11, { azimuth: 1 }), beam(2, 20)), join(beam(3, 30), beam(3, 31, { azimuth: 1 }))]

  it('are told with the records that hold them, and make up the scan', () => {
    const { volume, cuts, plan } = decodeCuts('KTLX', 0, records)
    expect(cuts.map((c) => [c.number, c.from, c.to, c.sweeps.map((s) => s.moment).join()])).toEqual([[1, 0, 1, 'REF,VEL'], [2, 1, 1, 'REF,VEL'], [3, 2, 2, 'REF,VEL']])
    expect(volume.sweeps).toEqual(cuts.flatMap((c) => c.sweeps))
    expect(volume).toEqual(decodeInflated('KTLX', 0, records))
    expect(plan.map((deg) => deg.toFixed(1))).toEqual(['0.5', '1.0', '1.5'])
  })

  it('come out of a part of the scan as they do out of all of it', () => {
    const whole = decodeCuts('KTLX', 0, records)
    const part = decodeCuts('KTLX', 0, records.slice(1), { plan: whole.plan, only: new Set([2, 3]) })
    expect(part.cuts.map((c) => c.sweeps)).toEqual(whole.cuts.slice(1).map((c) => c.sweeps))
    expect(part.cuts[0]!.sweeps[0]!.plannedDeg).toBeCloseTo(1, 2) // The plan was in the record that was left out.
    expect(decodeCuts('KTLX', 0, records.slice(1)).cuts[1]!.sweeps[0]).not.toHaveProperty('plannedDeg')
  })
})
