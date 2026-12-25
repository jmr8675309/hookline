import { describe, expect, it } from 'vitest'
import { decodeInflated } from '../src/core/level2/messages'
import { splitRecords } from '../src/core/level2/records'
import { readPast, type ScanIndex } from '../src/core/past-scan'
import { pictures, type FromScan } from '../src/core/products/make'
import { assertUsable, buildTilts, velocitiesOf } from '../src/core/tilts'
import { join, planFrame, radial, type Block } from './level2-made'

const ELEV_M = 370
const MOMENTS: FromScan[] = ['REF', 'VEL', 'SW', 'ZDR', 'RHO', 'PHI']

interface Turn {
  /** The angle the dish was told to go to, and how far off it was. */
  planned: number
  off: number
  /** What it measures, and how many gates of each. */
  gates: Record<string, number>
  /** The length of a gate, where it is not the 250 m of most radars. */
  gateM?: number
}

/**
 * A scan as a radar with repeated low sweeps makes it: echo and wind in turns of their own at the
 * lowest angle, both again later in the scan, and one turn for everything higher up.
 */
const TURNS: Turn[] = [
  { planned: 0.5, off: -0.03, gates: { REF: 6, ZDR: 6, RHO: 6 } },
  { planned: 0.5, off: 0.02, gates: { REF: 4, VEL: 4, SW: 4 } },
  { planned: 1.5, off: 0.01, gates: { REF: 5, VEL: 5 } },
  { planned: 2.4, off: 0, gates: { REF: 5, VEL: 5, ZDR: 5 } },
  { planned: 0.5, off: -0.01, gates: { REF: 6, ZDR: 6, RHO: 6 } },
  { planned: 0.5, off: 0.03, gates: { REF: 4, VEL: 4, SW: 4 } },
  { planned: 2.7, off: 0, gates: { REF: 5, VEL: 5, SW: 5 } },
]
/**
 * A scan as an airport radar makes it: at the lowest angle one turn that reaches far, with coarse
 * gates and echo alone, and then one with fine gates, as higher up. A tilt that holds gates finer
 * and coarser than FINE_GATE_KM in `src/core/tilts.ts` is split into a near one and a far one.
 */
const AIRPORT: Turn[] = [
  { planned: 0.5, off: 0, gateM: 300, gates: { REF: 6 } },
  { planned: 0.5, off: 0.01, gateM: 150, gates: { REF: 8, VEL: 8, SW: 8 } },
  { planned: 1.0, off: 0.01, gateM: 150, gates: { REF: 8, VEL: 8, SW: 8 } },
  { planned: 2.5, off: 0.01, gateM: 150, gates: { REF: 8, VEL: 8, SW: 8 } },
]
const BEAMS = 360

function header(): Uint8Array {
  const h = new Uint8Array(24)
  h.set(new TextEncoder().encode('AR2V0006.001'), 0)
  new DataView(h.buffer).setUint32(12, 20_812)
  new DataView(h.buffer).setUint32(16, 71_422_375)
  h.set(new TextEncoder().encode('KTLX'), 20)
  return h
}

function record(payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + payload.length)
  new DataView(out.buffer).setInt32(0, payload.length)
  out.set(payload, 4)
  return out
}

/** The first record holds the plan and no beams. Each of the others holds `perRecord` beams. */
function scanFile(perRecord = 120, turns = TURNS, finished = true): Uint8Array {
  const beams: Uint8Array[] = []
  turns.forEach((turn, t) => {
    for (let beam = 0; beam < BEAMS; beam++) {
      const size = turn.gateM === undefined ? {} : { gateM: turn.gateM }
      const blocks = Object.entries(turn.gates).map(([name, count]): Block => ({ name, ...size, gates: Array.from({ length: count }, (_, g) => 2 + ((beam * 7 + t * 31 + g * 13 + name.length) % 250)) }))
      const last = finished && t === turns.length - 1 && beam === BEAMS - 1
      beams.push(radial({ azimuth: beam, elevation: turn.planned + turn.off, elevationNumber: t + 1, spacing: 2, ms: 71_422_375 + beams.length * 40, status: last ? 4 : 1, blocks }))
    }
  })
  const records = [planFrame(turns.map((turn) => turn.planned))]
  for (let at = 0; at < beams.length; at += perRecord) records.push(join(...beams.slice(at, at + perRecord)))
  return join(header(), ...records.map(record))
}

/** Stands in for unpacking, and notes which records were asked for. */
function unpacker(file: Uint8Array) {
  const places = splitRecords(file).records.map((r) => r.byteOffset)
  const asked: number[] = []
  const inflate = (r: Uint8Array) => {
    asked.push(places.indexOf(r.byteOffset))
    return r
  }
  return { asked, inflate }
}

/** How a past scan was read before there was an index: all of it, every time. */
function before(file: Uint8Array, products: FromScan[], elevationDeg: number, far = false) {
  const { icao, startMs, records } = splitRecords(file)
  const volume = decodeInflated(icao, startMs, records)
  const tilts = buildTilts(volume)
  assertUsable(volume, tilts)
  return pictures(products, { tilts, velocities: velocitiesOf(volume.sweeps) }, elevationDeg, far, (volume.antennaM ?? ELEV_M) / 1000)
}

const ask = (products: FromScan[], elevationDeg: number, index?: ScanIndex) => ({ products, elevationDeg, far: false, elevM: ELEV_M, ...(index ? { index } : {}) })
const indexOf = (file: Uint8Array) => readPast(file, ask([], 0.5), (r) => r).index!
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

describe('readPast', () => {
  const file = scanFile()

  it('reads a scan whole the first time, and leaves an index of it', () => {
    const { asked, inflate } = unpacker(file)
    const got = readPast(file, ask(MOMENTS, 0.5), inflate)
    expect(asked).toEqual(range(0, 21))
    expect(got.sweeps).toEqual(before(file, MOMENTS, 0.5))
    expect(got.sweeps.REF!.gateCount).toBe(6)
    expect(got.index).toMatchObject({ bytes: file.length, records: 22 })
    expect(got.index!.tilts.map((t) => t.elevationDeg.toFixed(1))).toEqual(['0.5', '1.5', '2.4', '2.7'])
    expect(got.index!.cuts.map((c) => [c.number, c.from, c.to, c.velocity])).toEqual([
      [1, 1, 3, false], [2, 4, 6, true], [3, 7, 9, true], [4, 10, 12, true], [5, 13, 15, false], [6, 16, 18, true], [7, 19, 21, true],
    ])
  })

  it('then unpacks only the records of the tilts near the angle, and gives the same pictures', () => {
    const index = indexOf(file)
    const records: Record<string, number[]> = {
      0.5: [...range(1, 6), ...range(13, 18)], // Both visits of the lowest angle.
      0.75: [...range(1, 6), ...range(13, 18)],
      1.5: range(7, 9),
      2.5: range(10, 12).concat(range(19, 21)), // Two tilts are this close. Which one it is depends on the product.
      1.0: [],
      9: [],
    }
    for (const [angle, expected] of Object.entries(records)) {
      for (const products of [['REF'], ['VEL'], ['ZDR'], MOMENTS] as FromScan[][]) {
        const { asked, inflate } = unpacker(file)
        const got = readPast(file, ask(products, Number(angle), index), inflate)
        expect(asked, `${products.join()} at ${angle}`).toEqual(expected)
        expect(got.sweeps, `${products.join()} at ${angle}`).toEqual(before(file, products, Number(angle)))
        expect(got.index).toBeUndefined()
      }
    }
    expect(readPast(file, ask(['ZDR', 'SW'], 2.5, index), (r) => r).sweeps).toMatchObject({ ZDR: { plannedDeg: expect.closeTo(2.4, 2) }, SW: { plannedDeg: expect.closeTo(2.7, 2) } })
    expect(readPast(file, ask(MOMENTS, 1.0, index), (r) => r).sweeps).toEqual(Object.fromEntries(MOMENTS.map((m) => [m, null])))
  })

  it('gives the same pictures for the airport radar\'s far sweep too', () => {
    const airport = scanFile(120, AIRPORT)
    const index = indexOf(airport)
    const { icao, startMs, records } = splitRecords(airport)
    // The lowest angle is two tilts.
    expect(buildTilts(decodeInflated(icao, startMs, records)).map((t) => [t.elevationDeg.toFixed(1), t.far ?? false])).toEqual([['0.5', false], ['0.5', true], ['1.0', false], ['2.5', false]])
    for (const far of [false, true]) {
      const { asked, inflate } = unpacker(airport)
      const got = readPast(airport, { ...ask(MOMENTS, 0.5, index), far }, inflate)
      expect(asked, `far ${far}`).toEqual(range(1, 6)) // The two turns at that angle, for either of them.
      expect(got.index, `far ${far}`).toBeUndefined() // So it was not read whole after all.
      expect(got.sweeps, `far ${far}`).toEqual(before(airport, MOMENTS, 0.5, far))
      expect(got.sweeps.REF).toMatchObject({ gateCount: far ? 6 : 8, gateKm: expect.closeTo(far ? 0.3 : 0.15, 5) })
      expect(got.sweeps.VEL === null, `far ${far}`).toBe(far) // The far sweep measures echo alone.
    }
    // A scan without such a sweep has no far picture at all.
    expect(readPast(file, { ...ask(MOMENTS, 0.5, indexOf(file)), far: true }, (r) => r).sweeps).toEqual(Object.fromEntries(MOMENTS.map((m) => [m, null])))
  })

  it('takes every velocity sweep of the scan for unfolded wind, and leaves out the rest', () => {
    const index = indexOf(file)
    for (const products of [['CLEAN'], ['SHEAR'], ['DEBRIS'], ['REF', 'CLEAN', 'DEBRIS']] as FromScan[][]) {
      const { asked, inflate } = unpacker(file)
      const got = readPast(file, ask(products, 1.5, index), inflate)
      expect(asked).toEqual(range(4, 12).concat(range(16, 21))) // Not the two turns that measured no wind.
      expect(got.sweeps).toEqual(before(file, products, 1.5))
    }
    expect(readPast(file, ask(['CLEAN', 'DEBRIS'], 0.5, index), (r) => r).sweeps).toEqual(before(file, ['CLEAN', 'DEBRIS'], 0.5))
    const { asked, inflate } = unpacker(file)
    expect(readPast(file, ask(['CLEAN'], 9, index), inflate).sweeps).toEqual({ CLEAN: null })
    expect(asked).toEqual([])
  })

  it('reads the whole scan for the composite, which is made from all of it', () => {
    const { asked, inflate } = unpacker(file)
    const got = readPast(file, ask(['CREF', 'REF'], 1.5, indexOf(file)), inflate)
    expect(asked).toEqual(range(0, 21))
    expect(got.sweeps).toEqual(before(file, ['CREF', 'REF'], 1.5))
    expect(got.sweeps.CREF).not.toBeNull()
  })

  it('copes with records that hold the end of one turn and the start of the next', () => {
    const mixed = scanFile(100)
    const index = indexOf(mixed)
    expect(index.cuts.map((c) => [c.from, c.to])).toEqual([[1, 4], [4, 8], [8, 11], [11, 15], [15, 18], [19, 22], [22, 26]])
    for (const angle of [0.5, 1.5, 2.4, 2.7]) {
      expect(readPast(mixed, ask(MOMENTS, angle, index), (r) => r).sweeps).toEqual(before(mixed, MOMENTS, angle))
      expect(readPast(mixed, ask(['CLEAN', 'SHEAR'], angle, index), (r) => r).sweeps).toEqual(before(mixed, ['CLEAN', 'SHEAR'], angle))
    }
    const { asked, inflate } = unpacker(mixed)
    readPast(mixed, ask(['REF'], 1.5, index), inflate)
    expect(asked).toEqual(range(8, 11))
  })

  it('does not use the index of another file', () => {
    const other = scanFile(120, [...TURNS, { planned: 4, off: 0, gates: { REF: 5 } }])
    const { asked, inflate } = unpacker(other)
    const got = readPast(other, ask(['REF'], 4, indexOf(file)), inflate)
    expect(asked).toEqual(range(0, 24))
    expect(got.sweeps).toEqual(before(other, ['REF'], 4))
    expect(got.index!.records).toBe(25)
  })

  it('reads the scan whole after all when a part does not come out as the same tilts', () => {
    const index = indexOf(file)
    const wrong = { ...index, tilts: index.tilts.map((t, i) => (i === 1 ? { ...t, made: `${t.made} more` } : t)) }
    const { asked, inflate } = unpacker(file)
    const got = readPast(file, ask(['REF'], 1.5, wrong), inflate)
    expect(asked).toEqual([...range(7, 9), ...range(0, 21)])
    expect(got.sweeps).toEqual(before(file, ['REF'], 1.5))
    expect(got.index).toEqual(index)
  })

  it('still refuses a scan that the radar did not finish, and leaves no index of it', () => {
    const cut = scanFile(120, TURNS, false)
    expect(() => readPast(cut, ask(['REF'], 0.5), (r) => r)).toThrow(/stopped partway/)
    expect(() => before(cut, ['REF'], 0.5)).toThrow(/stopped partway/)
  })

  it('makes an index that can be sent to another thread', () => {
    expect(structuredClone(indexOf(file))).toEqual(indexOf(file))
  })
})
