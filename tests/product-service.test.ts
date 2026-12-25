import { describe, expect, it } from 'vitest'
import type { Grid, Moment, MomentSweep, Tilt } from '../src/core/types'
import { DecoderStoppedError } from '../src/main/decode-pool'
import { ProductService, type HeldScan, type ProductDeps } from '../src/main/product-service'

const MIN = 60_000
const SCAN_MS = Date.UTC(2026, 11, 24, 23, 0, 50)
const key = (time: string, code = 'EET') => `TLX_${code}_2026_12_24_${time}`
const sweep = (moment: string, startMs = SCAN_MS, beams = 1) => ({ moment, startMs, azimuthsDeg: new Float32Array(beams), raw: new Uint16Array(beams) }) as unknown as MomentSweep
const tilt = (deg: number, ...moments: Moment[]): Tilt => ({ elevationDeg: deg, byMoment: Object.fromEntries(moments.map((m) => [m, sweep(m)])) })
const scan = (over: Partial<HeldScan> = {}): HeldScan => ({
  id: 'a', site: 'KTLX', startMs: SCAN_MS, antennaM: 389, velocities: [], tilts: [tilt(0.48, 'REF', 'RHO', 'VEL'), tilt(0.88, 'REF', 'VEL'), tilt(6, 'REF')], ...over,
})
const grid = (timeMs: number) => ({ product: 'MESH', timeMs, raw: new Uint16Array(4) }) as unknown as Grid

function setup(over: Partial<ProductDeps> = {}) {
  const calls = { make: [] as string[], official: [] as (string | undefined)[], grid: [] as (number | undefined)[] }
  const t = { now: SCAN_MS + 6 * MIN }
  const service = new ProductService({
    make: async (r) => { calls.make.push(r.product); return sweep(r.product) },
    official: async (_r, held) => { calls.official.push(held?.key); return { key: key('23_00_50'), sweep: sweep('TOPS') } },
    grid: async (r) => { calls.grid.push(r.atMs); return { key: 'g', grid: grid(r.atMs ?? t.now) } },
    siteOf: async (id) => (id === 'PAHG' ? { id, name: '', lat: 60.7, lon: -151.4, elevM: 80 } : id === 'RKSG' ? { id, name: '', lat: 37, lon: 127, elevM: 80 } : { id, name: '', lat: 35.3, lon: -97.3, elevM: 370 }),
    nowMs: () => t.now,
    ...over,
  })
  return { service, calls, t }
}

describe('products from the scan itself', () => {
  it('gives a measured one at once, with the height of the antenna', async () => {
    const { service, calls } = setup()
    const s = scan()
    expect(await service.get(s, s.tilts[0]!, 'REF')).toEqual({ picture: { sweep: s.tilts[0]!.byMoment.REF, antennaM: 389 } })
    expect(calls.make).toEqual([])
  })

  it('works each one out once, also for two requests at once, and only for the tilt asked for', async () => {
    const { service, calls } = setup()
    const s = scan()
    const [low, high] = s.tilts as [Tilt, Tilt]
    const both = await Promise.all([service.get(s, low, 'CLEAN'), service.get(s, low, 'CLEAN'), service.get(s, low, 'SHEAR'), service.get(s, low, 'DEBRIS')])
    expect(both[0]).toBe(both[1])
    await service.get(s, low, 'SHEAR')
    expect(calls.make.sort()).toEqual(['CLEAN', 'DEBRIS', 'SHEAR'])
    await service.get(s, high, 'CLEAN')
    expect(calls.make).toHaveLength(4)
    await Promise.all(s.tilts.map((t) => service.get(s, t, 'CREF'))) // One picture for all tilts.
    expect(calls.make).toHaveLength(5)
    await service.get(scan(), low, 'CREF') // Another scan.
    expect(calls.make).toHaveLength(6)
  })

  it('says in plain words what there is none of', async () => {
    const { service } = setup()
    const s = scan()
    expect(await service.get(s, s.tilts[0]!, 'ZDR')).toEqual({ none: 'This radar does not measure this.' })
    expect(await service.get(s, s.tilts[2]!, 'SHEAR')).toEqual({ none: 'The radar did not measure this at this angle.' })
  })

  it('tries again after the decoder stopped, but not after a scan it cannot use', async () => {
    let error: Error | null = new DecoderStoppedError('crashed')
    const { service, calls } = setup({ make: async (r) => { calls.make.push(r.product); if (error) throw error; return sweep(r.product) } })
    const s = scan()
    await expect(service.get(s, s.tilts[0]!, 'CLEAN')).rejects.toThrow('crashed')
    error = null
    expect(await service.get(s, s.tilts[0]!, 'CLEAN')).toMatchObject({ picture: { sweep: { moment: 'CLEAN' } } })
    error = new Error('odd')
    for (let i = 0; i < 2; i++) expect(await service.get(s, s.tilts[1]!, 'CLEAN')).toEqual({ none: 'This could not be worked out from this scan.' })
    expect(calls.make).toHaveLength(3)
  })

  it('finds the tilt for an angle', async () => {
    const { service, calls } = setup()
    const s = scan()
    expect(await service.near(s, 'VEL', 0.8, false)).toEqual({ answer: { picture: { sweep: s.tilts[1]!.byMoment.VEL, antennaM: 389 } }, final: true })
    expect(await service.near(s, 'VEL', 6, false)).toBeNull()
    expect(await service.near(s, 'CREF', 45, false)).toHaveProperty('answer.picture')
    expect(await service.near(s, 'TOPS', 45, false)).toHaveProperty('answer.picture')
    expect(calls.make).toEqual(['CREF'])
  })

  it('uses the height of the site when the scan gives none', async () => {
    const heights: number[] = []
    const { service } = setup({ make: async (r) => { if ('siteKm' in r) heights.push(r.siteKm); return sweep(r.product) } })
    const { antennaM: _, ...bare } = scan()
    await service.get(scan(), scan().tilts[0]!, 'CREF')
    await service.get(bare, bare.tilts[0]!, 'CREF')
    expect(heights).toEqual([0.389, 0.37])
  })
})

describe('products of the radar', () => {
  const ask = (service: ProductService, s = scan()) => service.get(s, s.tilts[0]!, 'TOPS')

  it('keeps the file of this scan for good', async () => {
    const { service, calls, t } = setup()
    expect(await ask(service)).toMatchObject({ picture: { sweep: { moment: 'TOPS' }, antennaM: 389 } })
    t.now += 10 * MIN
    await Promise.all([ask(service), service.get(scan(), scan().tilts[1]!, 'TOPS')])
    expect(calls.official).toEqual([undefined])
  })

  it('shows the scan before while the new file has not come, and asks again soon', async () => {
    let file = key('22_54_27')
    const asked: (string | undefined)[] = []
    const { service, t } = setup({ official: async (_r, held) => { asked.push(held?.key); return held?.key === file ? held : { key: file, sweep: sweep('TOPS') } } })
    const first = await ask(service)
    expect(await ask(service)).toEqual(first)
    expect(asked).toHaveLength(1)
    t.now += 25_000
    file = key('23_00_50')
    expect(await ask(service)).not.toBe(first)
    t.now += 25_000
    await ask(service)
    expect(asked).toEqual([undefined, key('22_54_27')])
  })

  it('says whether a better one can still come', async () => {
    let file: string | null = null
    const { service, t } = setup({ official: async () => (file === null ? null : { key: file, sweep: sweep('TOPS') }) })
    const tops = () => service.official('KTLX', SCAN_MS, 'TOPS', 0.48)
    for (let i = 0; i < 2; i++) expect(await tops()).toMatchObject({ answer: { none: expect.any(String) }, final: false }) // Also when it is remembered.
    t.now += 25_000
    file = key('22_54_27')
    expect(await tops()).toMatchObject({ answer: { picture: {} }, final: false })
    t.now += 25_000
    file = key('23_00_50')
    for (let i = 0; i < 2; i++) expect(await tops()).toMatchObject({ answer: { picture: {} }, final: true })
    const never = setup({ official: async () => null })
    never.t.now = SCAN_MS + 31 * MIN
    expect(await never.service.official('KTLX', SCAN_MS, 'TOPS', 0.48)).toMatchObject({ answer: { none: expect.any(String) }, final: true })
    expect(await service.official('TMCO', SCAN_MS, 'TOPS', 0.48)).toMatchObject({ final: true })
  })

  it('goes on asking for a low tilt, because the radar repeats it within the scan', async () => {
    const { service, calls, t } = setup()
    const s = scan()
    for (let i = 0; i < 2; i++, t.now += 25_000) await service.get(s, s.tilts[0]!, 'KDP')
    expect(calls.official).toHaveLength(2)
    t.now += 60 * MIN
    for (let i = 0; i < 2; i++, t.now += 25_000) await service.get(s, s.tilts[0]!, 'KDP')
    expect(calls.official).toHaveLength(3)
    expect(await service.get(s, s.tilts[2]!, 'KDP')).toEqual({ none: 'The radar makes this for its lowest angles only.' })
  })

  it('says why there is none, and asks nothing for airport radars', async () => {
    const { service, calls } = setup()
    expect(await ask(service, scan({ site: 'TMCO' }))).toEqual({ none: 'This radar does not make this product.' })
    expect(calls.official).toEqual([])
    const dry = setup({ official: async (r) => ({ key: key('23_00_50'), sweep: sweep(r.product, SCAN_MS, 0) }) }).service
    expect(await dry.get(scan(), scan().tilts[0]!, 'RAIN1')).toEqual({ none: 'No rain has fallen in the last hour.' })
    expect(await ask(setup({ official: async () => null }).service)).toMatchObject({ none: expect.stringMatching(/20 minutes/) })
  })

  it('rejects when the network fails, and works again after that', async () => {
    let down = true
    const { service } = setup({ official: async () => { if (down) throw new Error('offline'); return { key: key('23_00_50'), sweep: sweep('TOPS') } } })
    await expect(ask(service)).rejects.toThrow('offline')
    down = false
    expect(await ask(service)).toHaveProperty('picture')
  })

  it('stops the work for a site that is no longer chosen, and forgets it', async () => {
    let signal: AbortSignal | undefined
    const { service } = setup({ official: (_r, _h, s) => { signal = s; return new Promise((_ok, no) => s.addEventListener('abort', () => no(s.reason))) } })
    const failed = expect(ask(service)).rejects.toBeDefined()
    await Promise.resolve()
    service.stop()
    await failed
    expect(signal!.aborted).toBe(true)
  })
})

describe('national maps', () => {
  const ask = (service: ProductService, site = 'KTLX', product: 'MESH' | 'ROTATION' = 'MESH') => { const s = scan({ site }); return service.get(s, s.tilts[0]!, product) }

  it('asks for a newer one each minute, once for several requests', async () => {
    const { service, calls, t } = setup()
    const [first] = await Promise.all([ask(service), ask(service), service.grid('KTLX', 'MESH')])
    expect(first).toMatchObject({ picture: { grid: { timeMs: t.now } } })
    t.now += 50_000
    await ask(service)
    expect(calls.grid).toEqual([undefined])
    t.now += 20_000
    await ask(service)
    expect(calls.grid).toHaveLength(2)
  })

  it('says whether a better map can still come', async () => {
    const { service, t } = setup()
    expect(await service.grid('KTLX', 'MESH')).toMatchObject({ final: false })
    t.now = SCAN_MS + 8 * MIN
    expect(await service.grid('KTLX', 'MESH', SCAN_MS)).toMatchObject({ final: false })
    t.now = SCAN_MS + 11 * MIN
    expect(await service.grid('KTLX', 'MESH', SCAN_MS)).toMatchObject({ final: true })
    expect(await service.grid('RKSG', 'MESH')).toMatchObject({ final: true })
  })

  it('takes the map that fits a past scan, and keeps it', async () => {
    const { service, calls, t } = setup()
    t.now = SCAN_MS + 60 * MIN
    for (let i = 0; i < 2; i++, t.now += 10 * MIN) await service.grid('KTLX', 'MESH', SCAN_MS)
    expect(calls.grid).toEqual([SCAN_MS + 5 * MIN])
    await service.grid('KTLX', 'MESH', t.now - MIN) // So new that the newest map is the one that fits.
    expect(calls.grid.at(-1)).toBeUndefined()
  })

  it('works on a few past maps at a time, but on one for the screen at once', async () => {
    const open: (() => void)[] = []
    const { service, t } = setup({ grid: (r) => new Promise((done) => open.push(() => done({ key: 'g', grid: grid(r.atMs ?? 0) }))) })
    t.now = SCAN_MS + 600 * MIN
    const past = Array.from({ length: 9 }, (_, i) => service.grid('KTLX', 'MESH', SCAN_MS + i * MIN))
    const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
    await settle()
    expect(open).toHaveLength(4)
    const now = ask(service)
    await settle()
    expect(open).toHaveLength(5)
    open[4]!()
    await now
    for (let i = 0; i < 20; i++) { open.forEach((go) => go()); await settle() }
    expect(await Promise.all(past)).toHaveLength(9)
  })

  it('says where there is none', async () => {
    const { service, calls } = setup({ grid: async () => null })
    expect(await ask(service, 'PAHG', 'ROTATION')).toEqual({ none: 'There is no rotation map for Alaska.' })
    expect(await ask(service, 'RKSG')).toEqual({ none: 'The national map does not reach this radar.' })
    expect(await ask(service)).toMatchObject({ none: expect.stringMatching(/20 minutes/) })
    expect(calls.grid).toEqual([])
  })
})
