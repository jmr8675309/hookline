import { describe, expect, it } from 'vitest'
import { parseRotation, parseTable, parseTracks } from '../src/core/level3/storms'
import { HttpError } from '../src/main/feeds/bucket'
import { StormService } from '../src/main/storm-service'
import type { StormStatus } from '../src/shared/api'

const words = (...n: number[]) => n.flatMap((x) => [(x >> 8) & 255, x & 255])
const packet = (code: number, data: number[]) => [...words(code, data.length), ...data]
type Point = [east: number, north: number]
/** A storm in the drawing part, in quarter kilometers. */
const cell = (id: string, at: Point, ...ahead: Point[]) => [
  ...packet(2, words(...at, 0x2220)), ...packet(15, [...words(...at), ...new TextEncoder().encode(id)]),
  ...packet(23, packet(6, words(...at, 0, 0))),
  ...(ahead.length > 0 ? packet(24, [...packet(2, words(...ahead[0]!, 0x2320)), ...packet(6, words(...at, ...ahead.flat()))]) : []),
]

/** A Level 3 file whose text lines are kept apart by control bytes, as in real ones. */
export function file(code: number, lines: string[], lat = 39947, lon = -74411, drawn: number[] = []): Uint8Array {
  const text = [...(drawn.length > 0 ? [...words(-1, 1, 0, 16 + drawn.length, 1, -1, 0, drawn.length), ...drawn] : [])].map((c) => String.fromCharCode(c)).join('') + lines.map((l) => `\x00P${l}\x00\x01`).join('')
  const out = new Uint8Array(30 + 120 + text.length)
  out.set(new TextEncoder().encode('SDUS31 KPHI 242215\r\r\nNSTDIX\r\r\n'))
  const v = new DataView(out.buffer, 30)
  v.setUint32(8, 120 + text.length)
  v.setInt32(20, lat)
  v.setInt32(24, lon)
  v.setUint16(30, code)
  v.setUint32(108, drawn.length > 0 ? 60 : 0)
  v.setUint16(40, 20812) // 2026-12-24
  v.setUint32(42, 80_142) // 22:15:42
  out.set(Uint8Array.from(text, (c) => c.charCodeAt(0)), 150)
  return out
}
// Lines from real files of 2026-12-24.
const NST = [
  ' STORM    CURRENT POSITION              FORECAST POSITIONS               ERROR  ',
  '  D9      73/ 98   208/ 55      68/109    64/119   NO DATA   NO DATA    1.3/ 3.2',
  '  G7     183/ 92     NEW       NO DATA   NO DATA   NO DATA   NO DATA    0.0/ 0.0',
  '  H6     197/ 96   209/ 56     195/ 82   192/ 69   188/ 55   181/ 42    0.6/ 0.5',
]
// D9 at 73 degrees and 98 nautical miles. K2 is past the end of the text table.
const CELLS = [
  ...cell('D9', [694, 212], [749, 302], [792, 387]), ...cell('G7', [-36, -681]),
  ...cell('K2', [66, 106], [117, 160]),
]
const tracks = (lat?: number) => file(58, NST, lat, undefined, CELLS)
const NCR = [
  ' STM ID  AZ/RAN TVS  MDA  POSH/POH/MX SIZE VIL DBZM  HT  TOP  FCST MVMT ',
  '    D9  130/108 NONE NONE    0/ 20/<0.50     3  48 18.2  22.9  230/ 68  ',
  '    H6  158/ 36 TVS     5   70/100/ 1.75    45  62  6.1 > 8.1  183/  0  ',
  '    G7  234/132 NONE NONE     UNKNOWN       16  49 19.5  24.6  229/ 39  ',
]
const NMD = [
  ' CIRC  AZRAN   SR STM |-LOW LEVEL-|  |--DEPTH--|  |-MAX RV-| TVS  MOTION   MSI  ',
  ' 939  216/ 87  7  G1  41   55  < 8   >11  100       8     41  N           4224  ',
  ' 740  214/ 99  7  H6  33   44  <10   >12  100      11     34  N  350/ 21  3546  ',
  ' 951  219/ 27  5L G8  34   36  < 1   > 3   59       2     35  Y           3580  ',
]

describe('storm files', () => {
  it('reads tracks, also of storms that the text table leaves out', () => {
    const f = parseTracks(tracks())
    expect(f).toMatchObject({ lat: 39.947, lon: -74.411, timeMs: Date.UTC(2026, 11, 24, 22, 15, 42) })
    expect(f.rows.map((r) => [r.id, r.movement, r.forecast.map((p) => p.minutes)])).toEqual([
      ['D9', { fromDeg: 208, knots: 55 }, [15, 30]], ['G7', null, []], ['K2', { fromDeg: 223, knots: 40 }, [15]],
    ])
    expect(f.rows[0]!.azDeg).toBeCloseTo(73, 0)
    expect(f.rows[0]!.km / 1.852).toBeCloseTo(98, 0)
    expect(f.rows[2]!.forecast[0]!.azDeg).toBeCloseTo(36.2, 1)
    expect(parseTracks(file(58, [])).rows).toEqual([])
  })
  it('reads hail, strength and tornado signatures', () => {
    const { rows } = parseTable(file(37, NCR))
    expect(rows.get('D9')).toEqual({ tvs: false, hail: { severeChance: 0, chance: 20, under: true, maxInches: 0.5 }, vil: 3, maxDbz: 48, topKft: 22.9 })
    expect(rows.get('H6')).toEqual({ tvs: true, hail: { severeChance: 70, chance: 100, under: false, maxInches: 1.75 }, vil: 45, maxDbz: 62, topKft: 8.1, topAtLeast: true })
    expect(rows.get('G7')).toMatchObject({ hail: null, vil: 16, maxDbz: 49 })
    expect(rows.size).toBe(3)
  })
  it('reads rotation', () => {
    expect(parseRotation(file(141, NMD)).rows).toEqual([
      { number: 939, azDeg: 216, km: 87 * 1.852, rank: 7, lowLevel: false, storm: 'G1', lowKnots: 41, baseKft: 8, baseUnder: true, maxKnots: 41, tvs: false },
      { number: 740, azDeg: 214, km: 99 * 1.852, rank: 7, lowLevel: false, storm: 'H6', lowKnots: 33, baseKft: 10, baseUnder: true, maxKnots: 34, tvs: false },
      { number: 951, azDeg: 219, km: 27 * 1.852, rank: 5, lowLevel: true, storm: 'G8', lowKnots: 34, baseKft: 1, baseUnder: true, maxKnots: 35, tvs: true },
    ])
    expect(parseRotation(file(141, [])).rows).toEqual([])
  })
  it('refuses other products and cut-off files', () => {
    expect(() => parseTracks(file(37, NCR))).toThrow(/product 58/)
    expect(() => parseTracks(tracks().subarray(0, 300))).toThrow(/cut off/)
    expect(() => parseTracks(new Uint8Array(20))).toThrow(/cut off/)
    expect(() => parseTracks(tracks(95_000))).toThrow(/position/)
    expect(() => parseTracks(file(58, [], undefined, undefined, [...words(15, 900), 0, 0]))).toThrow(/cut off/)
  })
})

describe('StormService', () => {
  const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve() }
  const T = Date.UTC(2026, 11, 24, 22, 20)
  function setup() {
    const files: Record<string, Uint8Array | Error> = { NST: tracks(), NCR: file(37, NCR), NMD: file(141, NMD) }
    const seen: StormStatus[] = []
    const waits: (() => void)[] = []
    const delays: number[] = []
    const world = { key: 'DIX_NST_2026_12_24_22_15_42' as string | null | Error, table: 'DIX_NCR_2026_12_24_22_15_42' as string | null, now: T, fetched: [] as string[] }
    const service = new StormService({
      latest: async (_site, code) => { if (code === 'NCR') return world.table; if (world.key instanceof Error) throw world.key; return world.key },
      fetchFile: async (key) => { world.fetched.push(key); const f = files[key.slice(4, 7)]!; if (f instanceof Error) throw f; return f },
      nowMs: () => world.now, emit: (s) => void seen.push(s), after: (ms, run) => { delays.push(ms); waits.push(run); return () => {} },
    })
    return { service, files, seen, world, delays, last: () => seen.at(-1)!, again: async () => { waits.at(-1)!(); await settle() } }
  }

  it('puts tracks, hail and rotation together', async () => {
    const t = setup()
    t.service.select('KDIX')
    expect(t.last()).toEqual({ site: 'KDIX', nowMs: T, loading: true, detailed: false, rotationLoaded: false, timeMs: null, storms: [], rotations: [], problem: null })
    await settle()
    expect(t.last().loading).toBe(false)
    expect(t.last().problem).toBeNull()
    expect(t.last().storms.slice(0, 3)).toMatchObject([{ id: 'D9', details: { maxDbz: 48 } }, { id: 'G7' }, { id: 'K2', details: null }])
    expect(t.last().rotations).toHaveLength(3)
    expect(t.last().storms.filter((x) => x.alone).map((x) => x.id)).toEqual(['Rotation 939', 'Rotation 740', 'Rotation 951']) // Their storms are not in this file.
    expect(t.last().rotations[2]).toMatchObject({ storm: 'Rotation 951', tvs: true })
    const d9 = t.last().storms[0]!
    expect(d9.lat).toBeCloseTo(40.41, 1) // 98 nautical miles to the east-northeast.
    expect(d9.lon).toBeCloseTo(-72.36, 1)
    expect(d9.forecast[1]!.lat).toBeGreaterThan(d9.lat) // From the southwest, so it moves northeast.
    expect(t.world.fetched).toHaveLength(3)
    await t.again()
    expect(t.world.fetched).toHaveLength(3) // The same scan is not loaded twice.
  })

  it.each([['NCR', /^Hail details missing/], ['NMD', /^Rotation missing/]])('asks again for %s that comes late, and says so until it is there', async (code, problem) => {
    const t = setup()
    const real = t.files[code]!
    t.files[code] = new HttpError(404, new URL('https://x.test/a'))
    t.service.select('KDIX')
    await settle()
    expect(t.last().storms.filter((x) => !x.alone)).toHaveLength(3)
    expect(t.last().problem).toMatch(problem)
    // What has not arrived is not known, which differs from a radar that gives none.
    expect([t.last().detailed, t.last().rotationLoaded]).toEqual([code !== 'NCR', code !== 'NMD'])
    if (code === 'NMD') expect(t.last().rotations).toEqual([])
    expect(t.delays.at(-1)).toBe(15_000)
    await t.again()
    expect(t.last().problem).toMatch(problem)
    t.files[code] = real
    await t.again()
    expect(t.last()).toMatchObject({ problem: null, detailed: true, rotationLoaded: true, storms: [{ details: { maxDbz: 48 } }, {}, {}, {}, {}, {}], rotations: [{}, {}, {}] })
    expect(t.world.fetched.filter((k) => k.includes('_NST_'))).toHaveLength(1)
    expect(t.delays.at(-1)).toBe(60_000)
  })

  it('keeps the storms through a failed check, but not for long', async () => {
    const t = setup()
    t.service.select('KDIX')
    await settle()
    t.world.key = new Error('offline')
    await t.again()
    expect(t.last()).toMatchObject({ loading: false, storms: { length: 6 }, problem: expect.stringMatching(/Trying again/) })
    t.world.now += 30 * 60_000
    await t.again()
    expect(t.last()).toMatchObject({ storms: [], problem: expect.stringMatching(/Trying again/) })
  })

  it('tells a radar without storms from one that sends nothing', async () => {
    const t = setup()
    t.world.key = null
    t.service.select('KDIX')
    await settle()
    expect(t.last()).toMatchObject({ storms: [], timeMs: null, problem: null, loading: false })
    t.world.now += 30 * 60_000 // Now both files are old.
    t.world.key = 'DIX_NST_2026_12_24_22_15_42'
    await t.again()
    expect(t.last()).toMatchObject({ storms: [], timeMs: null, problem: 'No storm data is coming from this radar.' })
    t.world.table = 'DIX_NCR_2026_12_24_22_46_00'
    await t.again()
    expect(t.last()).toMatchObject({ storms: [], timeMs: null, problem: null })
    t.world.table = null
    await t.again()
    expect(t.last().problem).toMatch(/No storm data/)
  })

  it('checks at once when asked, and drops the check that was under way', async () => {
    const t = setup()
    t.service.refresh() // No site yet.
    t.service.select('KDIX')
    t.service.refresh()
    await settle()
    expect(t.last().storms).toHaveLength(6)
    expect(t.delays).toHaveLength(1)
  })

  it('keeps the whole scan before while parts of the newest are missing, but not for long', async () => {
    const t = setup()
    t.service.select('KDIX')
    await settle()
    const before = t.last()
    const real = t.files['NMD']!
    t.files['NMD'] = new HttpError(404, new URL('https://x.test/a'))
    t.world.key = 'DIX_NST_2026_12_24_22_21_00'
    await t.again()
    expect(t.last()).toMatchObject({ rotations: before.rotations, rotationLoaded: true, storms: before.storms, problem: null })
    expect(t.delays.at(-1)).toBe(15_000)
    for (let i = 0; i < 6; i++) await t.again()
    expect(t.last()).toMatchObject({ rotations: [], rotationLoaded: false, problem: expect.stringMatching(/^Rotation missing/) })
    t.files['NMD'] = real
    await t.again()
    expect(t.last()).toMatchObject({ rotations: [{}, {}, {}], problem: null })
    expect(t.delays.at(-1)).toBe(60_000)
  })

  it('forgets the site before', async () => {
    const t = setup()
    t.service.select('KDIX')
    t.service.select('KTLX')
    await settle()
    expect(t.seen.filter((s) => s.site === 'KDIX').every((s) => s.storms.length === 0)).toBe(true)
    expect(t.last().site).toBe('KTLX')
  })
})
