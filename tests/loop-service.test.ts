import { describe, expect, it } from 'vitest'
import type { ScanIndex } from '../src/core/past-scan'
import type { MomentSweep, Product } from '../src/core/types'
import { DecoderStoppedError } from '../src/main/decode-pool'
import { BadScanError } from '../src/main/feeds/level2'
import { LoopService, type LoopDeps } from '../src/main/loop-service'

const sweepOf = (moment: Product, gates = 10) => ({ moment, elevationDeg: 0.5, raw: new Uint16Array(gates) }) as unknown as MomentSweep
/** A radar without the other four things that can be measured. */
const reads = (gates?: number): LoopDeps['decode'] => async (_site, _file, products) => ({
  sweeps: Object.fromEntries(products.map((p) => [p, ['SW', 'ZDR', 'RHO', 'PHI'].includes(p) ? null : sweepOf(p, gates)])), antennaM: 400,
})
/** Reflectivity of 200 bytes and velocity of 100, and nothing else. */
const echoAndWind: LoopDeps['decode'] = async (_site, _file, products) => ({
  sweeps: Object.fromEntries(products.map((p) => [p, p === 'REF' ? sweepOf(p, 100) : p === 'VEL' ? sweepOf(p, 50) : null])),
})
const key = (n: number, site = 'KTLX') => `2026/12/24/${site}/${site}20261224_${String(n).padStart(2, '0')}0000_V06`

function setup(over: Partial<LoopDeps> = {}, cacheBytes?: number) {
  const calls = { fetch: [] as string[], decode: 0, lists: 0, products: [] as string[][] }
  const loop = new LoopService({
    newestKey: () => key(5),
    onScreen: () => ({ id: key(5), startMs: Date.UTC(2026, 11, 24, 5) }),
    fromScreen: async (product) => ({ answer: { picture: { sweep: sweepOf(product, 1) } }, final: true }),
    keysUpTo: async (_newest, count) => { calls.lists++; return [1, 2, 3, 4, 5].slice(-count).map((n) => key(n)) },
    fetchScan: async (k) => { calls.fetch.push(k); return new Uint8Array(1) },
    fromFeed: async (site, product, scanMs) => ({ answer: { picture: { sweep: { ...sweepOf(product), startMs: scanMs, site } as MomentSweep } }, final: true }),
    ...over,
    decode: (...asked) => { calls.decode++; calls.products.push(asked[2]); return (over.decode ?? reads())(...asked) },
  }, cacheBytes)
  loop.select('KTLX')
  return { loop, calls }
}

/** That scan has no such picture, and never will. */
const NONE = { picture: null, final: true }

describe('LoopService', () => {
  it('lists scans oldest first, with their times', async () => {
    const { loop } = setup()
    expect(await loop.list(2)).toEqual([
      { id: key(4), startMs: Date.UTC(2026, 11, 24, 4) }, { id: key(5), startMs: Date.UTC(2026, 11, 24, 5) },
    ])
  })

  it('has nothing to list before the first scan has loaded', async () => {
    expect(await setup({ newestKey: () => null, onScreen: () => null }).loop.list(10)).toEqual([])
  })

  it('ends with the scan being made, which has no file, and lists the files only once', async () => {
    let screen = { id: 'live/KTLX/1', startMs: 7 }
    const { loop, calls } = setup({ onScreen: () => ({ ...screen, tilts: [] }) })
    expect((await loop.list(3)).map((f) => f.id)).toEqual([key(4), key(5), 'live/KTLX/1'])
    screen = { id: 'live/KTLX/2', startMs: 7 }
    expect(await loop.list(3)).toEqual([{ id: key(4), startMs: expect.any(Number) }, { id: key(5), startMs: expect.any(Number) }, screen])
    expect(calls.lists).toBe(1)
    expect(await loop.frame('live/KTLX/2', 'CLEAN', 0.5, false)).toMatchObject({ picture: { sweep: { moment: 'CLEAN' } }, final: false })
    expect(await loop.frame('live/KTLX/1', 'CLEAN', 0.5, false)).toEqual(NONE) // It has gone on since.
    await expect(loop.frame('live/KTLX/3', 'CLEAN', 0.5, false)).rejects.toThrow(/not in the loop/)
    expect(calls.fetch).toEqual([])
  })

  it('shows the scan being made when no file has loaded yet', async () => {
    const screen = { id: 'live/KTLX/1', startMs: 7 }
    expect(await setup({ newestKey: () => null, onScreen: () => screen }).loop.list(3)).toEqual([screen])
  })

  it('takes the scan on screen as it is held, without reading its file', async () => {
    const { loop, calls } = setup()
    await loop.list(3)
    expect(await loop.frame(key(5), 'SHEAR', 0.5, false)).toMatchObject({ picture: { sweep: { moment: 'SHEAR' } }, final: true })
    expect(calls.fetch).toEqual([])
    const none = setup({ fromScreen: async () => ({ answer: { none: 'No' }, final: true }) }).loop
    await none.list(3)
    expect(await none.frame(key(5), 'ZDR', 0.5, false)).toEqual({ ...NONE, none: 'No' })
  })

  it('reads a scan once for all products that the page asks for together', async () => {
    const { loop, calls } = setup()
    await loop.list(5)
    const asked = ['REF', 'CLEAN', 'SHEAR', 'CREF', 'VEL', 'DEBRIS'] as const
    const got = await Promise.all(asked.map((p) => loop.frame(key(3), p, 0.5, false)))
    expect(got.map(({ picture: p }) => p && 'sweep' in p && p.sweep.moment)).toEqual(asked)
    expect(calls.decode).toBe(1)
    expect((await loop.frame(key(3), 'CREF', 4, false)).picture).not.toBeNull() // The same for every angle.
    expect(calls.decode).toBe(1)
    await loop.frame(key(3), 'REF', 0.5, true) // The far tilt of an airport radar is another one.
    expect(calls.decode).toBe(2)
  })

  it('reads a scan again for a product that was wanted too late, and works out only what is asked for', async () => {
    const waiting: (() => void)[] = []
    const { loop, calls } = setup({ decode: (...asked) => new Promise((done) => void waiting.push(() => done(reads()(...asked)))) })
    await loop.list(5)
    const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
    const first = loop.frame(key(3), 'CLEAN', 0.5, false)
    await settle()
    const late = loop.frame(key(3), 'SHEAR', 0.5, false)
    waiting[0]!()
    await first
    await settle()
    waiting[1]!()
    expect(await late).toMatchObject({ picture: { sweep: { moment: 'SHEAR' } } })
    expect(calls.products).toEqual([['CLEAN'], ['CLEAN', 'SHEAR']])
  })

  it('asks the feeds for what is not in the file', async () => {
    const { loop, calls } = setup()
    await loop.list(5)
    for (const product of ['TOPS', 'MESH'] as const) {
      expect(await loop.frame(key(3), product, 0.5, false)).toMatchObject({ picture: { sweep: { moment: product, startMs: Date.UTC(2026, 11, 24, 3), site: 'KTLX' } }, final: true })
    }
    expect(calls.fetch).toEqual([])
    const dry = setup({ fromFeed: async () => ({ answer: { none: 'No rain has fallen in the last hour.' }, final: true }) }).loop
    await dry.list(5)
    expect(await dry.frame(key(3), 'RAIN1', 0.5, false)).toEqual({ ...NONE, none: 'No rain has fallen in the last hour.' })
  })

  it('takes the national map from the time of the newest scan, not the map of now', async () => {
    const now = { sweep: { ...sweepOf('MESH'), startMs: Date.UTC(2026, 11, 29) } as MomentSweep }
    const { loop } = setup({ fromScreen: async () => ({ answer: { picture: now }, final: false }) })
    await loop.list(5)
    expect(await loop.frame(key(5), 'MESH', 0.5, false)).toMatchObject({ picture: { sweep: { startMs: Date.UTC(2026, 11, 24, 5) } }, final: true })
  })

  it('says when a better picture can still come', async () => {
    const early = { sweep: sweepOf('TOPS') }
    const { loop } = setup({ fromFeed: async (_s, product) => ({ answer: product === 'TOPS' ? { picture: early } : { none: 'Not yet' }, final: false }), fromScreen: async () => ({ answer: { none: 'Not yet' }, final: false }) })
    await loop.list(5)
    expect(await loop.frame(key(3), 'TOPS', 0.5, false)).toEqual({ picture: early, final: false })
    expect(await loop.frame(key(3), 'VIL', 0.5, false)).toEqual({ picture: null, final: false, none: 'Not yet' })
    expect(await loop.frame(key(5), 'VIL', 0.5, false)).toEqual({ picture: null, final: false, none: 'Not yet' })
  })

  it('never calls a picture of the scan being made final, also not one that is missing', async () => {
    const { loop } = setup({ onScreen: () => ({ id: 'live/KTLX/1', startMs: 7 }), fromScreen: async (product) => (product === 'VEL' ? null : { answer: { picture: { sweep: sweepOf(product) } }, final: true }) })
    await loop.list(3)
    expect(await loop.frame('live/KTLX/1', 'REF', 0.5, false)).toMatchObject({ picture: { sweep: { moment: 'REF' } }, final: false })
    expect(await loop.frame('live/KTLX/1', 'VEL', 0.5, false)).toEqual({ picture: null, final: false })
  })

  it('tells when a listed scan and the one before it began, and refuses any other', async () => {
    const { loop } = setup({ onScreen: () => ({ id: 'live/KTLX/1', startMs: Date.UTC(2026, 11, 24, 6) }) })
    await loop.list(4)
    const hour = (n: number) => Date.UTC(2026, 11, 24, n)
    expect(loop.scan(key(4))).toEqual({ site: 'KTLX', startMs: hour(4), beforeMs: hour(3) })
    expect(loop.scan(key(3))).toEqual({ site: 'KTLX', startMs: hour(3), beforeMs: hour(2) }) // Not in the list itself.
    expect(loop.scan('live/KTLX/1')).toEqual({ site: 'KTLX', startMs: hour(6), beforeMs: hour(5) })
    for (const id of [key(1), key(2), 'x']) expect(() => loop.scan(id)).toThrow(/not in the loop/)
    const { loop: short } = setup()
    expect(await short.list(9)).toHaveLength(5)
    expect(short.scan(key(1)).beforeMs).toBeNull()
    loop.stop()
    expect(() => loop.scan(key(4))).toThrow(/not in the loop/)
  })

  it('gives a frame, and another product of the same tilt without decoding again', async () => {
    const { loop, calls } = setup()
    await loop.list(5)
    expect(await loop.frame(key(3), 'REF', 0.5, false)).toMatchObject({ picture: { sweep: { moment: 'REF' }, antennaM: 400 }, final: true })
    expect(await loop.frame(key(3), 'VEL', 0.5, false)).toMatchObject({ picture: { sweep: { moment: 'VEL' } }, final: true })
    expect(calls).toMatchObject({ fetch: [key(3)], decode: 1 })
  })

  it('goes by the newest request for a list, also when an older one is answered last', async () => {
    const answers: (() => void)[] = []
    const { loop } = setup({ keysUpTo: (_newest, count) => new Promise((done) => void answers.push(() => done([1, 2, 3, 4, 5].slice(-count).map((n) => key(n))))) })
    const lists = [loop.list(2), loop.list(5)]
    answers[1]!()
    answers[0]!()
    await Promise.all(lists)
    expect((await loop.frame(key(1), 'REF', 0.5, false)).picture).not.toBeNull()
  })

  it('refuses scans it did not list', async () => {
    const { loop, calls } = setup()
    await loop.list(2)
    await expect(loop.frame(key(1), 'REF', 0.5, false)).rejects.toThrow(/not in the loop/)
    await expect(loop.frame('../../secret', 'REF', 0.5, false)).rejects.toThrow(/not in the loop/)
    expect(calls.fetch).toEqual([])
  })

  it('answers null for a broken scan, and does not fetch it again', async () => {
    let tries = 0
    const failing: Partial<LoopDeps>[] = [
      { decode: async () => { tries++; throw new Error('incomplete') } },
      { fetchScan: async () => { tries++; throw new BadScanError('empty') } },
    ]
    for (const bad of failing) {
      tries = 0
      const { loop } = setup(bad)
      await loop.list(5)
      expect(await loop.frame(key(3), 'REF', 0.5, false)).toEqual(NONE)
      expect(await loop.frame(key(3), 'VEL', 0.5, false)).toEqual(NONE)
      expect(tries).toBe(1)
    }
  })

  it('answers null when a scan lacks the tilt, and still tries its other tilts', async () => {
    const { loop } = setup({ decode: (site, f, products, deg, ...rest) => (deg === 0.5 ? reads()(site, f, products, deg, ...rest) : Promise.resolve({ sweeps: {} })) })
    await loop.list(5)
    expect(await loop.frame(key(3), 'REF', 19.5, false)).toEqual(NONE)
    expect((await loop.frame(key(3), 'REF', 0.5, false)).picture).not.toBeNull()
  })

  it('passes on connection and decoder trouble, so that it can be tried again', async () => {
    let fail: Error | null = new Error('offline')
    const { loop } = setup({ fetchScan: async () => { if (fail) throw fail; return new Uint8Array(1) }, })
    await loop.list(5)
    await expect(loop.frame(key(3), 'REF', 0.5, false)).rejects.toThrow('offline')
    fail = new DecoderStoppedError('crashed')
    await expect(loop.frame(key(3), 'REF', 0.5, false)).rejects.toThrow('crashed')
    fail = null
    expect((await loop.frame(key(3), 'REF', 0.5, false)).picture).not.toBeNull()
  })

  it('works once for two requests for the same tilt', async () => {
    const { loop, calls } = setup()
    await loop.list(5)
    await Promise.all([loop.frame(key(3), 'REF', 0.5, false), loop.frame(key(3), 'VEL', 0.5, false)])
    expect(calls.decode).toBe(1)
  })

  it('stops the work of the site before', async () => {
    let signal: AbortSignal | undefined
    const { loop } = setup({ fetchScan: (_k, s) => { signal = s; return new Promise((_ok, no) => s.addEventListener('abort', () => no(s.reason))) } })
    await loop.list(5)
    const frame = loop.frame(key(3), 'REF', 0.5, false)
    const failed = expect(frame).rejects.toBeDefined()
    loop.select('KMHX')
    await failed
    expect(signal!.aborted).toBe(true)
    await expect(loop.frame(key(3), 'REF', 0.5, false)).rejects.toThrow(/not in the loop/)
  })

  it('keeps memory within its limit, dropping what was used longest ago', async () => {
    const { loop, calls } = setup({ decode: reads(150) }, 1000) // What is asked for has 900 bytes: three pictures of 300.
    await loop.list(5)
    await loop.frame(key(1), 'REF', 0.5, false)
    await loop.frame(key(2), 'REF', 0.5, false)
    await loop.frame(key(1), 'REF', 0.5, false) // Now 2 is the oldest.
    await loop.frame(key(3), 'REF', 0.5, false)
    await loop.frame(key(4), 'REF', 0.5, false)
    expect(calls.decode).toBe(4)
    await loop.frame(key(1), 'REF', 0.5, false)
    expect(calls.decode).toBe(4)
    await loop.frame(key(2), 'REF', 0.5, false)
    expect(calls.decode).toBe(5)
  })

  /**
   * A loop of so many past scans, newest last, with pictures a thousandth of the size of the lowest
   * tilt of KVAX on 25 December 2026: reflectivity 720 x 1832 gates, the other five 720 x 1192.
   * So the 500 MB of the app are 500 kB here.
   */
  async function longLoop(count: number) {
    const gates = (p: string) => (p === 'REF' ? 1319 : 858)
    const stamp = (n: number) => `2026/12/24/KTLX/KTLX20261224_${String(Math.floor(n / 60)).padStart(2, '0')}${String(n % 60).padStart(2, '0')}00_V06`
    const scans = Array.from({ length: count }, (_, n) => stamp(n))
    const { loop, calls } = setup({
      newestKey: () => scans.at(-1)!,
      onScreen: () => ({ id: 'live/KTLX/1', startMs: 7 }),
      keysUpTo: async (_newest, most) => scans.slice(-most),
      decode: async (_site, _file, products) => ({ sweeps: Object.fromEntries(products.map((p) => [p, sweepOf(p, gates(p))])) }),
    }, 500_000)
    await loop.list(count + 1)
    const sweepOfScan = async (id: string, product: 'REF' | 'VEL', tilt = 0.5) => ((await loop.frame(id, product, tilt, false)).picture as { sweep: MomentSweep }).sweep
    /** The radar has finished one more scan, and the oldest one leaves the loop. Gives the new one. */
    const moveOn = async () => {
      scans.push(stamp(scans.length))
      await loop.list(count + 1)
      return scans.at(-1)!
    }
    return { loop, scans, calls, sweepOfScan, moveOn }
  }

  it('keeps every scan of an 80-scan loop of one product, and reads none of them again', async () => {
    const { scans, calls, sweepOfScan } = await longLoop(80)
    const first = []
    for (const id of scans) first.push(await sweepOfScan(id, 'REF'))
    expect(first.map((s) => s.moment)).toEqual(scans.map(() => 'REF'))
    expect(calls.decode).toBe(80)
    for (const [n, id] of scans.entries()) expect(await sweepOfScan(id, 'REF')).toBe(first[n]) // The very same picture.
    expect(calls.decode).toBe(80)
  })

  it('changes the product of a 40-scan loop without reading a scan again', async () => {
    const { scans, calls, sweepOfScan } = await longLoop(40)
    const newestFirst = [...scans].reverse() // The order in which the page asks.
    for (const id of newestFirst) await sweepOfScan(id, 'REF')
    expect(calls.decode).toBe(40)
    const wind = []
    for (const id of newestFirst) wind.push(await sweepOfScan(id, 'VEL'))
    expect(wind.map((s) => s.moment)).toEqual(scans.map(() => 'VEL'))
    expect(calls.decode).toBe(40)
    for (const id of newestFirst) await sweepOfScan(id, 'REF') // And back.
    for (const [n, id] of newestFirst.entries()) expect(await sweepOfScan(id, 'VEL')).toBe(wind[n])
    expect(calls.decode).toBe(40)
  })

  it('changes the product of a 40-scan loop without reading a scan again, also after another tilt was looked at', async () => {
    const { scans, calls, sweepOfScan } = await longLoop(40)
    const newestFirst = [...scans].reverse()
    for (const id of newestFirst) await sweepOfScan(id, 'REF', 0.5)
    for (const id of newestFirst) await sweepOfScan(id, 'REF', 0.9)
    expect(calls.decode).toBe(80)
    for (const id of newestFirst) expect((await sweepOfScan(id, 'VEL', 0.9)).moment).toBe('VEL')
    expect(calls.decode).toBe(80)
    // Of the tilt before, only as many went as had to: 40 scans with all six are 449 kB of the 500.
    for (const id of newestFirst) await sweepOfScan(id, 'REF', 0.5)
    expect(calls.decode).toBe(101)
  })

  it('changes the product of a 40-scan loop without reading a scan again, also after the loop has moved on', async () => {
    const { scans, calls, sweepOfScan, moveOn } = await longLoop(40)
    for (const id of [...scans].reverse()) await sweepOfScan(id, 'REF')
    for (let n = 0; n < 5; n++) await sweepOfScan(await moveOn(), 'REF')
    expect(calls.decode).toBe(45)
    const now = scans.slice(-40).reverse()
    for (const id of now) expect((await sweepOfScan(id, 'VEL')).moment).toBe('VEL')
    expect(calls.decode).toBe(45)
  })

  it('holds only a tenth of unasked pictures for a loop too long to fit whole, where they save no reading', async () => {
    const { loop, scans, sweepOfScan } = await longLoop(80)
    expect(loop.bytes).toBe(0)
    for (const id of [...scans].reverse()) await sweepOfScan(id, 'REF')
    const asked = 80 * 1319 * 2
    expect(loop.bytes).toBeGreaterThanOrEqual(asked)
    expect(loop.bytes).toBeLessThanOrEqual(asked + 50_000) // 261 kB, not the 500 that are allowed.
    const { loop: short, scans: few, sweepOfScan: ofFew } = await longLoop(40)
    for (const id of [...few].reverse()) await ofFew(id, 'REF')
    expect(short.bytes).toBe(40 * (1319 + 5 * 858) * 2) // All six of every scan: here they do save it.
  })

  it('never lets what came along unasked push out a picture that was asked for', async () => {
    const { loop, calls } = setup({ decode: echoAndWind }, 1000) // The four that are asked for leave room for two that came along.
    await loop.list(5)
    for (const n of [1, 2, 3, 4]) await loop.frame(key(n), 'REF', 0.5, false)
    for (const n of [1, 2, 3, 4]) await loop.frame(key(n), 'REF', 0.5, false)
    expect(calls.decode).toBe(4)
    await loop.frame(key(4), 'VEL', 0.5, false) // Of the scan read last it is still there.
    expect(calls.decode).toBe(4)
    await loop.frame(key(1), 'VEL', 0.5, false) // Of the scan read first it had to go.
    expect(calls.decode).toBe(5)
  })

  it('keeps a picture that came along once it is asked for', async () => {
    const { loop, calls } = setup({ decode: echoAndWind }, 1000)
    await loop.list(5)
    await loop.frame(key(1), 'REF', 0.5, false)
    await loop.frame(key(1), 'VEL', 0.5, false)
    await loop.list(5) // The page starts over, and now wants reflectivity alone.
    await loop.frame(key(2), 'REF', 0.5, false) // Its velocity comes along.
    await loop.frame(key(1), 'VEL', 0.5, false)
    expect(calls.decode).toBe(2)
  })

  it('hands what a whole reading found of a scan to every later reading of it, also after another radar', async () => {
    const found = (records: number): ScanIndex => ({ bytes: 1, records, plan: [], tilts: [], cuts: [] })
    const given: (ScanIndex | undefined)[] = []
    // Only a whole reading gives an index.
    const decode: LoopDeps['decode'] = async (...asked) => { given.push(asked[6]); return { ...(await reads()(...asked)), ...(asked[6] ? {} : { index: found(given.length) }) } }
    const { loop } = setup({ decode })
    await loop.list(5)
    await loop.frame(key(3), 'REF', 0.5, false)
    await loop.frame(key(3), 'REF', 1.5, false)
    await loop.frame(key(4), 'REF', 1.5, false)
    expect(given).toEqual([undefined, found(1), undefined])
    loop.select('KMHX')
    loop.select('KTLX')
    await loop.list(5)
    await loop.frame(key(3), 'REF', 0.5, false)
    await loop.frame(key(4), 'REF', 0.5, false)
    expect(given.slice(3)).toEqual([found(1), found(3)])
  })
})
