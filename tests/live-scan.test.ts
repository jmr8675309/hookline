import { beforeEach, describe, expect, it, vi } from 'vitest'
import { completeTilts, mergeTilts, newLiveCache } from '../src/core/live-scan'
import type { Moment, MomentSweep, Tilt } from '../src/core/types'

/** Nothing here can pack bzip2, so the records of these tests are not packed. */
const unpack = vi.hoisted(() => ({ calls: 0 }))
vi.mock('../src/core/level2/records', async (original) => ({
  ...(await original<typeof import('../src/core/level2/records')>()),
  inflateRecord: (record: Uint8Array) => {
    unpack.calls++
    if (record[0] === 0xbd) throw new Error('damaged')
    return record.slice()
  },
}))
beforeEach(() => { unpack.calls = 0 })

const DAY = 20_812
const join = (...parts: Uint8Array[]) => new Uint8Array(Buffer.concat(parts))
const text = (s: string) => new TextEncoder().encode(s)

/** A beam 1 degree wide with two gates of each product. The second gate tells which circle it is from. */
function beam(o: { number: number; deg: number; az: number; ms: number; status: number; moments: Moment[] }): Uint8Array {
  const blocks = o.moments.map((name) => {
    const b = new Uint8Array(30)
    const v = new DataView(b.buffer)
    b.set(text('D' + name.padEnd(3)))
    v.setUint16(8, 2)
    v.setUint16(10, 2125)
    v.setUint16(12, 250)
    v.setUint8(19, 8)
    v.setFloat32(20, 2)
    v.setFloat32(24, 66)
    b.set([100, o.number], 28)
    return b
  })
  const start = 32 + 4 * blocks.length
  const out = new Uint8Array(28 + start + 30 * blocks.length)
  const v = new DataView(out.buffer)
  v.setUint16(12, (out.length - 12) / 2)
  v.setUint8(15, 31)
  v.setUint32(28 + 4, o.ms)
  v.setUint16(28 + 8, DAY)
  v.setFloat32(28 + 12, o.az)
  v.setUint8(28 + 20, 2)
  v.setUint8(28 + 21, o.status)
  v.setUint8(28 + 22, o.number)
  v.setFloat32(28 + 24, o.deg)
  v.setUint16(28 + 30, blocks.length)
  blocks.forEach((b, i) => {
    v.setUint32(28 + 32 + 4 * i, start + 30 * i)
    out.set(b, 28 + start + 30 * i)
  })
  return out
}
/** Beams `from` to `to` of a circle that takes 36 seconds, starting `at` seconds into the scan. */
const beams = (number: number, deg: number, at: number, moments: Moment[], from = 0, to = 360, last = 2) =>
  join(...Array.from({ length: to - from }, (_, i) => {
    const az = from + i
    return beam({ number, deg, az, ms: at * 1000 + az * 100, moments, status: az === 0 ? (number === 1 ? 3 : 0) : az === 359 ? last : 1 })
  }))
/** Message 5: the angle of each elevation number. */
function plan(...degs: number[]): Uint8Array {
  const out = new Uint8Array(2432)
  const v = new DataView(out.buffer)
  v.setUint8(15, 5)
  v.setUint16(28 + 6, degs.length)
  degs.forEach((d, i) => v.setInt16(28 + 22 + i * 46, Math.round((d * 65536) / 360)))
  return out
}
const packed = (...messages: Uint8Array[]) => {
  const body = join(...messages)
  const size = new Uint8Array(4)
  new DataView(size.buffer).setInt32(0, body.length)
  return join(size, body)
}
const header = () => {
  const out = new Uint8Array(24)
  out.set(text('AR2V0006.001'))
  new DataView(out.buffer).setUint32(12, DAY)
  out.set(text('KTLX'), 20)
  return out
}
const first = (...messages: Uint8Array[]) => join(header(), packed(...messages))
/** 0.5 degrees in two sweeps, then 0.9. */
const scan = () => [
  first(plan(0.5, 0.5, 0.9)),
  packed(beams(1, 0.52, 0, ['REF', 'RHO'], 0, 180)),
  packed(beams(1, 0.52, 0, ['REF', 'RHO'], 180)),
  packed(beams(2, 0.48, 40, ['VEL'], 0, 180)),
  packed(beams(2, 0.48, 40, ['VEL'], 180)),
  packed(beams(3, 0.9, 80, ['REF', 'VEL'], 0, 180)),
  packed(beams(3, 0.9, 80, ['REF', 'VEL'], 180, 360, 4)),
]
const shape = (tilts: Tilt[]) => tilts.map((t) => `${t.elevationDeg.toFixed(1)} ${Object.keys(t.byMoment).sort()}`)

describe('completeTilts', () => {
  it('gives a tilt once its circle is whole: reflectivity first, velocity later', () => {
    const pieces = scan()
    const cache = newLiveCache()
    const seen = pieces.map((_, i) => shape(completeTilts(pieces.slice(0, i + 1), cache).tilts))
    expect(seen).toEqual([[], [], ['0.5 REF,RHO'], ['0.5 REF,RHO'], ['0.5 REF,RHO,VEL'], ['0.5 REF,RHO,VEL'], ['0.5 REF,RHO,VEL', '0.9 REF,VEL']])
    expect(unpack.calls).toBe(pieces.length) // Each piece only once.
    const done = completeTilts(pieces, cache)
    expect(done).toMatchObject({ finished: true, circles: 3, startMs: Date.UTC(2026, 11, 24) })
    expect(done.velocities.map((s) => s.elevationDeg.toFixed(2))).toEqual(['0.48', '0.90'])
    expect(done.velocities[0]).toBe(done.tilts[0]!.byMoment.VEL)
    expect(done.tilts[0]!.byMoment.REF).toMatchObject({ plannedDeg: expect.closeTo(0.5, 2), gateCount: 2 })
    expect(done.tilts[0]!.byMoment.REF!.raw).toHaveLength(720)
    expect(completeTilts(pieces)).toEqual(done) // The same without a cache.
  })

  it('works without the plan message, and with several circles in one record', () => {
    const { tilts } = completeTilts([first(new Uint8Array(2432)), packed(beams(1, 0.52, 0, ['REF']), beams(2, 0.48, 40, ['VEL']), beams(3, 0.9, 80, ['REF'], 0, 100))])
    expect(shape(tilts)).toEqual(['0.5 REF,VEL'])
    expect(tilts[0]!.byMoment.REF).not.toHaveProperty('plannedDeg')
    expect([...new Set(tilts[0]!.byMoment.REF!.raw)]).toEqual([100, 1])
  })

  it('takes the start of the next elevation as the end, but never shows a part of a circle', () => {
    const [start] = scan()
    const unmarked = packed(beams(1, 0.5, 0, ['REF'], 0, 360, 1))
    const cut = packed(beams(1, 0.5, 0, ['REF'], 0, 200))
    const next = packed(beams(2, 0.5, 40, ['VEL'], 0, 10))
    expect(completeTilts([start!, unmarked]).tilts).toEqual([])
    expect(shape(completeTilts([start!, unmarked, next]).tilts)).toEqual(['0.5 REF'])
    expect(completeTilts([start!, cut, next]).tilts).toEqual([])
  })

  it('does not join two halves that lie minutes apart', () => {
    const [start] = scan()
    expect(completeTilts([start!, packed(beams(1, 0.5, 0, ['REF'], 0, 180)), packed(beams(1, 0.5, 100, ['REF'], 180))]).tilts).toEqual([])
  })

  it('keeps what came before a damaged piece and leaves out all after it', () => {
    const pieces = scan()
    pieces[3] = packed(Uint8Array.of(0xbd))
    const cache = newLiveCache()
    expect(completeTilts(pieces, cache)).toMatchObject({ finished: false, circles: 1 })
    expect(completeTilts([...pieces, packed(beams(4, 2, 200, ['REF']))], cache).circles).toBe(1)
    pieces[3] = scan()[3]!.subarray(0, 50) // Cut off.
    expect(shape(completeTilts(pieces).tilts)).toEqual(['0.5 REF,RHO'])
  })

  it('starts over for another scan, knows copies again, and recovers when its sweeps were given away', () => {
    const cache = newLiveCache()
    const pieces = scan()
    completeTilts(pieces, cache)
    expect(completeTilts(pieces.map((p) => p.slice()), cache).circles).toBe(3)
    expect(unpack.calls).toBe(7)
    structuredClone(null, { transfer: [completeTilts(pieces, cache).tilts[0]!.byMoment.REF!.raw.buffer as ArrayBuffer] })
    expect(completeTilts(pieces, cache).tilts[0]!.byMoment.REF!.raw).toHaveLength(720)
    const other = [first(plan(1.5)), packed(beams(1, 1.5, 300, ['REF']))]
    expect(shape(completeTilts(other, cache).tilts)).toEqual(['1.5 REF'])
  })

  it('refuses pieces that do not begin with a scan', () => {
    expect(() => completeTilts([])).toThrow()
    expect(() => completeTilts(scan().slice(1))).toThrow(/Not a Level 2 file/)
  })
})

const MIN = 60_000
const sweep = (moment: Moment, deg: number, startMs: number, planned = true): MomentSweep => ({
  moment, elevationDeg: deg, ...(planned ? { plannedDeg: deg } : {}), startMs, azimuthsDeg: new Float32Array(1), azWidthDeg: 1,
  gateCount: 1, firstGateKm: 2, gateKm: 0.25, scale: 2, offset: 66, raw: new Uint16Array(1),
})
const tilt = (deg: number, startMs: number, moments: Moment[] = ['REF', 'VEL'], planned = true): Tilt => ({
  elevationDeg: deg, byMoment: Object.fromEntries(moments.map((m) => [m, sweep(m, deg, startMs, planned)])),
})
const times = (tilts: Tilt[]) => tilts.map((t) => [t.elevationDeg, t.byMoment.REF?.startMs, t.byMoment.VEL?.startMs])

describe('mergeTilts', () => {
  const older = [tilt(0.5, 0), tilt(0.9, MIN), tilt(1.3, 2 * MIN)]

  it('takes each product from the new scan where it has it, else from the one before', () => {
    const newer = [tilt(0.5, 5 * MIN, ['REF'])]
    expect(times(mergeTilts(newer, older))).toEqual([[0.5, 5 * MIN, 0], [0.9, MIN, MIN], [1.3, 2 * MIN, 2 * MIN]])
    expect(times(newer)).toEqual([[0.5, 5 * MIN, undefined]]) // Unchanged.
    expect(times(mergeTilts([], older))).toEqual(times(older))
    expect(times(mergeTilts(newer, []))).toEqual(times(newer))
  })

  it('keeps tilts of another pattern only until the new scan is finished', () => {
    const newer = [tilt(0.5, 5 * MIN), tilt(1.5, 6 * MIN)]
    expect(times(mergeTilts(newer, older)).map(([deg]) => deg)).toEqual([0.5, 0.9, 1.3, 1.5])
    expect(mergeTilts(newer, older, true)).toEqual(newer)
  })

  it('tells planned tilts apart that are 0.08 degrees apart, and allows drift in measured ones', () => {
    expect(mergeTilts([tilt(0.48, 5 * MIN)], [tilt(0.4, 0)])).toHaveLength(2)
    expect(mergeTilts([tilt(0.48, 5 * MIN)], [tilt(0.4, 0, ['REF'], false)])).toHaveLength(1)
  })

  it('leaves out sweeps from before an outage', () => {
    expect(times(mergeTilts([tilt(0.5, 60 * MIN, ['REF'])], older))).toEqual([[0.5, 60 * MIN, undefined]])
  })

  it('prefers the new scan also when its clock was set back', () => {
    expect(times(mergeTilts([tilt(0.5, -4 * MIN, ['REF'])], older))[0]).toEqual([0.5, -4 * MIN, 0])
  })
})
