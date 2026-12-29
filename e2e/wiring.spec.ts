import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { PRODUCTS } from '../src/core/products/catalog'
import type { RadarStatus } from '../src/shared/api'
import { freshProfile, launch } from './launch'

// These run on the real main process, which e2e/fake.ts replaces everywhere else.

test('the feed sets the clock, and a radar that is down is looked for over two weeks', async () => {
  const { app, page } = await launch(await freshProfile())
  await app.evaluate(() => {
    const g = globalThis as any
    g.days = []
    g.fetch = async (url: URL | string) => {
      g.days.push(new URL(url).searchParams.get('prefix')!.slice(0, 10))
      return new Response('<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>', { headers: { date: new Date(Date.now() + 72 * 3_600_000).toUTCString() } })
    }
  })
  const aheadMs = await page.evaluate(() => new Promise<number>((done) => {
    const { hookline } = window as any
    hookline.onStatus((s: RadarStatus) => { if (!s.loading) done(s.nowMs - Date.now()) })
    void hookline.selectSite('KTLX')
  }))
  expect(Math.abs(aheadMs / 3_600_000 - 72)).toBeLessThan(0.01)
  const days = new Set(await app.evaluate(() => (globalThis as any).days as string[]))
  expect(days.size).toBeGreaterThanOrEqual(14)
  expect(days).toContain(new Date(Date.now() + 72 * 3_600_000).toISOString().slice(0, 10).replaceAll('-', '/'))
  await app.close()
})

test('each tilt button gets its own tilt, from a live scan', async () => {
  const profile = await freshProfile()
  const { app, page } = await launch(profile)
  const tilts = await page.evaluate(async () => {
    const { hookline } = window as any
    const status = await new Promise<RadarStatus>((done) => {
      // A scan that is still being made can begin with one tilt.
      hookline.onStatus((s: RadarStatus) => s.scan && (!s.scan.live || s.scan.tilts.length > 2) && done(s))
      void hookline.selectSite('KTLX')
    })
    const { id, tilts } = status.scan!
    return Promise.all(tilts.map(async (t, i) => {
      const { sweep } = (await hookline.getProduct(id, i, t.moments[0])).picture
      return { label: t.elevationDeg, measured: sweep.elevationDeg, asked: t.moments[0], got: sweep.moment }
    }))
  })
  expect(tilts.length).toBeGreaterThan(2)
  for (const t of tilts) {
    expect(Math.abs(t.label - t.measured)).toBeLessThan(0.25)
    expect(t.got).toBe(t.asked)
  }
  expect(await readFile(join(profile, 'stations.json'), 'utf8')).toContain('KTLX')
  await app.close()
})

test('waking the PC looks for a new scan at once, and a broken last scan leads to the one before', async () => {
  const { app, page } = await launch(await freshProfile())
  await app.evaluate(() => {
    const g = globalThis as any
    g.lists = 0
    g.files = []
    const day = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10)
    const name = (time: string) => `${day.replaceAll('-', '/')}/KTLX/KTLX${day.replaceAll('-', '')}_${time}_V06`
    g.fetch = async (address: URL | string) => {
      const url = new URL(address)
      const headers = { date: new Date().toUTCString() }
      const prefix = url.searchParams.get('prefix')
      if (prefix === null) {
        g.files.push(url.pathname.slice(-10))
        return new Response(null, { status: 416, headers })
      }
      g.lists++
      const keys = prefix.startsWith(day.replaceAll('-', '/')) ? [name('100000'), name('110000')] : []
      return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${keys.map((k) => `<Key>${k}</Key>`).join('')}</ListBucketResult>`, { headers })
    }
  })
  await page.evaluate(() => (window as any).hookline.selectSite('KTLX'))
  await expect.poll(() => app.evaluate(() => (globalThis as any).files)).toEqual(['110000_V06', '100000_V06'])
  await page.waitForTimeout(500)
  const before = await app.evaluate(() => (globalThis as any).lists)
  await app.evaluate(({ powerMonitor }) => void powerMonitor.emit('resume'))
  await expect.poll(() => app.evaluate(() => (globalThis as any).lists), { timeout: 5000 }).toBeGreaterThan(before)
  await app.close()
})

test('past scans come from the live feed, and only the ones that were listed', async () => {
  test.setTimeout(60_000)
  const { app, page } = await launch(await freshProfile())
  const r = await page.evaluate(async () => {
    const api = (window as any).hookline
    const refused = (p: Promise<unknown>) => p.then(() => false, () => true)
    const none = await api.selectSite('KTLX').then(() => api.listFrames(3))
    await new Promise<void>((done) => api.onStatus((s: any) => s.scan && (!s.scan.live || s.scan.tilts.length > 2) && done()))
    const list = await api.listFrames(3)
    const { picture: frame, final } = await api.getFrame(list[0].id, 'VEL', 0.5, false)
    const motions = await Promise.all(list.map((f: any) => api.getMotion(f.id)))
    const bad = await Promise.all([
      api.listFrames(1), api.listFrames(81), api.listFrames('3'), api.getFrame('2026/12/24/KMHX/x', 'REF', 0.5, false),
      api.getFrame(list[0].id, 'NOPE', 0.5, false), api.getFrame(list[0].id, 'REF', NaN, false), api.getFrame(list[0].id, 'REF', '0', false),
      api.getFrame(list[0].id, 'REF', 0.5), api.getFrame(list[0].id, 'SRV', 0.5, false),
      api.getMotion('2026/12/24/KMHX/x'), api.getMotion(7), api.getMotion(undefined),
      api.getProduct(list[2].id, 0, 'SRV'), api.getProduct(list[2].id, 0.5, 'REF'), api.getProduct(7, 0, 'REF'), api.getProduct(list[2].id, 0, 'toString'),
    ].map(refused))
    const gone = await api.getProduct('2026/12/24/KMHX/x', 0, 'REF')
    return { none: none.length, final, motions, times: list.map((f: any) => f.startMs), ids: list.map((f: any) => f.id.slice(16, 20)), moment: frame.sweep.moment, off: frame.sweep.startMs - list[0].startMs, deg: frame.sweep.elevationDeg, rows: frame.sweep.azimuthsDeg.length, bad, gone }
  })
  expect(r).toMatchObject({ none: 0, moment: 'VEL', final: true, rows: 720, bad: Array(16).fill(true), gone: null })
  for (const motion of r.motions) if (motion !== null) expect(motion).toEqual({ fromDeg: expect.any(Number), ms: expect.any(Number) })
  expect(r.ids.slice(0, 2)).toEqual(['KTLX', 'KTLX']) // The last one can be a scan that is still being made.
  expect([...r.times].sort()).toEqual(r.times)
  expect(Math.abs(r.deg - 0.5)).toBeLessThan(0.2)
  expect(r.off).toBeGreaterThanOrEqual(0)
  expect(r.off).toBeLessThan(10 * 60_000)
  await app.close()
})

test('the sky is answered for the chosen radar only, and a damaged lightning file is left out once', async () => {
  const { app, page } = await launch(await freshProfile())
  await page.evaluate(() => (window as any).hookline.listSites())
  await app.evaluate(() => {
    const g = globalThis as any
    g.parts = 0
    // One lightning file of a minute ago, which holds nothing but zeros. No pictures.
    const time = new Date(Date.now() - 60_000)
    const day = Math.floor((time.getTime() - Date.UTC(time.getUTCFullYear(), 0, 1)) / 86_400_000) + 1
    const stamp = `${time.getUTCFullYear()}${String(day).padStart(3, '0')}${time.toISOString().slice(11, 19).replaceAll(':', '')}0`
    g.fetch = async (address: URL | string) => {
      const url = new URL(address)
      const prefix = url.searchParams.get('prefix')
      const headers = { date: new Date().toUTCString() }
      if (prefix === null) { g.parts++; return new Response(new Uint8Array(100), { status: 206, headers: { 'content-range': 'bytes 0-99/100' } }) }
      const key = `${prefix}${stamp}_e${stamp}_c${stamp}.nc`
      const found = prefix.startsWith('GLM') && prefix.includes(`/${stamp.slice(4, 7)}/${stamp.slice(7, 9)}/`)
      return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${found ? `<Key>${key}</Key>` : ''}</ListBucketResult>`, { headers })
    }
  })
  const r = await page.evaluate(async () => {
    const { hookline } = window as any
    const refused = (p: Promise<unknown>) => p.then(() => false, () => true)
    const early = await Promise.all([hookline.getFlashes('KTLX', null), hookline.getSatellite('KTLX', 'IR', null)].map(refused))
    void hookline.selectSite('KTLX')
    const picture = await hookline.getSatellite('KTLX', 'IR', null)
    const flashes = [await hookline.getFlashes('KTLX', null), await hookline.getFlashes('KTLX', null)]
    const bad = await Promise.all([
      hookline.getFlashes('KVNX', null), hookline.getSatellite('KVNX', 'IR', null), hookline.getFlashes(null, null), hookline.getSatellite('ktlx', 'IR', null),
      hookline.getFlashes('KTLX', 'now'), hookline.getSatellite('KTLX', 'NOPE', null),
    ].map(refused))
    void hookline.selectSite('PAHG')
    return { early, picture, flashes, bad, north: await hookline.getFlashes('PAHG', null), old: await refused(hookline.getFlashes('KTLX', null)) }
  })
  expect(r).toMatchObject({ early: [true, true], picture: { none: expect.any(String) }, bad: Array(6).fill(true), north: null, old: true })
  // Nothing could be read, which must not pass for no lightning.
  expect(r.flashes).toEqual(Array(2).fill({ flashes: [], newestMs: null }))
  expect(await app.evaluate(() => (globalThis as any).parts)).toBe(1)
  await app.close()
})

/** In the page. Follows a radar and asks for products of whatever scan is the newest. */
const follow = (page: Page, site: string) => page.evaluate((site) => {
  const w = window as any
  w.seen = []
  w.hookline.onStatus((s: RadarStatus) => { if (s.site === site && s.scan) w.seen.push(s.scan) })
  w.ask = async (product: string, elevationDeg = 0.5) => {
    for (;;) {
      const scan = w.seen.at(-1)
      const tilt = scan.tilts.reduce((best: number, t: any, i: number) => (Math.abs(t.elevationDeg - elevationDeg) < Math.abs(scan.tilts[best].elevationDeg - elevationDeg) ? i : best), 0)
      const began = performance.now()
      const answer = await w.hookline.getProduct(scan.id, tilt, product)
      if (!answer) continue // A new circle came in the meantime.
      const ms = Math.round(performance.now() - began)
      const p = answer.picture?.sweep ?? answer.picture?.grid
      const filled = p ? p.raw.reduce((n: number, code: number) => n + (code > 1 ? 1 : 0), 0) : 0
      return { product, ms, filled, none: answer.none ?? null, name: p && (p.moment ?? p.product), startMs: p && (p.startMs ?? p.timeMs), bytes: p?.raw.byteLength ?? 0, live: scan.live === true }
    }
  }
  void w.hookline.selectSite(site)
}, site)
const firstScan = (page: Page) => page.waitForFunction(() => (window as any).seen.some((s: any) => !s.id.startsWith('live/') || s.tilts.length > 2), undefined, { timeout: 40_000 })

type Asking = { product: string; ms: number; filled: number; none: string | null; name: string; startMs: number; bytes: number; live: boolean }
const askAll = (page: Page, products: readonly string[]) => page.evaluate(async (products) => {
  const out = []
  for (const p of products) out.push([await (window as any).ask(p), await (window as any).ask(p)])
  return out
}, products) as Promise<[Asking, Asking][]>
const show = (rows: [Asking, Asking][]) => console.log(rows.map(([a, b]) => `${a.product.padEnd(9)} ${String(a.ms).padStart(5)} ms, again ${String(b.ms).padStart(4)} ms  ${a.none ?? `${a.filled} gates`}`).join('\n'))

const ASKED = PRODUCTS.filter((p) => p !== 'SRV')
const FROM_SCAN = ['REF', 'CLEAN', 'RHO', 'ZDR', 'CREF', 'SHEAR', 'DEBRIS', 'PHI', 'SW', 'VEL']

test('every product comes from the real feeds, and at once the second time', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launch(await freshProfile())
  await follow(page, 'KTLX')
  await firstScan(page)
  const rows = await askAll(page, ASKED)
  show(rows)
  for (const [first] of rows) {
    if (first.none === null) expect(first.name).toBe(first.product)
    else expect(first.none).toMatch(/^[A-Z].*\.$/)
    if (first.none === null) expect(Date.now() - first.startMs).toBeLessThan(40 * 60_000)
  }
  expect(rows.filter(([r]) => r.none === null).map(([r]) => r.product)).toEqual(expect.arrayContaining(FROM_SCAN.filter((p) => p !== 'DEBRIS')))
  // The page can ask for eight at once.
  const all = await page.evaluate((products) => Promise.all(products.map((p) => (window as any).ask(p, 0.9))), ASKED)
  expect(all).toHaveLength(ASKED.length)
  await app.close()
})

test('a loop has every product too', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launch(await freshProfile())
  await follow(page, 'KTLX')
  await firstScan(page)
  const r = await page.evaluate(async (products) => {
    const { hookline } = window as any
    const frames = await hookline.listFrames(4)
    const began = performance.now()
    const got = await Promise.all(frames.slice(0, 2).map((f: any) => Promise.all(products.map((p) => hookline.getFrame(f.id, p, 0.5, false).then(({ picture: x }: any) => [p, x && (x.grid?.timeMs ?? x.sweep.startMs) - f.startMs])))))
    const ms = performance.now() - began
    const again = performance.now()
    await Promise.all(products.map((p) => hookline.getFrame(frames[0].id, p, 0.5, false)))
    return { got, ms: Math.round(ms), again: Math.round(performance.now() - again), last: frames.at(-1).id === (window as any).seen.at(-1).id }
  }, ASKED)
  console.log(`Two scans, all products: ${r.ms} ms. One again: ${r.again} ms.`, JSON.stringify(r.got[0]))
  for (const scan of r.got as [string, number | null][][]) for (const [product, off] of scan) {
    if (FROM_SCAN.includes(product)) expect(off, product).not.toBeNull()
    if (off !== null) expect(Math.abs(off), product).toBeLessThan(25 * 60_000)
  }
  await app.close()
})

test('an airport radar gives its own products, both kinds of lowest tilt, and storms', async () => {
  test.setTimeout(120_000)
  const { app, page } = await launch(await freshProfile())
  expect((await page.evaluate(() => (window as any).hookline.listSites())).filter((s: any) => s.id.startsWith('T')).length).toBeGreaterThan(40)
  await page.evaluate(() => (window as any).hookline.onStorms((s: any) => ((window as any).storms = s)))
  await follow(page, 'TMCO')
  await firstScan(page)
  const rows = await askAll(page, ASKED)
  show(rows)
  const none = rows.filter(([r]) => r.none !== null).map(([r]) => [r.product, r.none])
  expect(none).toEqual(expect.arrayContaining([['RHO', 'This radar does not measure this.'], ['TOPS', 'This radar does not make this product.']]))
  expect(rows.filter(([r]) => r.none === null).map(([r]) => r.product)).toEqual(expect.arrayContaining(['REF', 'CLEAN', 'SHEAR', 'CREF', 'VEL', 'SW']))
  const r = await page.evaluate(async () => {
    const { hookline, seen } = window as any
    const { tilts, antennaM } = seen.at(-1)
    const [past] = await hookline.listFrames(3)
    const range = ({ picture }: any) => picture.sweep.gateCount * picture.sweep.gateKm
    return { far: tilts.map((t: any) => t.far === true), deg: tilts[0].elevationDeg, antennaM, id: past.id, near: range(await hookline.getFrame(past.id, 'REF', tilts[0].elevationDeg, false)), farKm: range(await hookline.getFrame(past.id, 'REF', tilts[0].elevationDeg, true)) }
  })
  expect(r.far.slice(0, 3)).toEqual([false, true, false])
  expect(r.near).toBeLessThan(100)
  expect(r.farKm).toBeGreaterThan(400)
  expect(r.antennaM).toBeLessThan(70)
  await page.waitForFunction(() => (window as any).storms?.site === 'TMCO' && !(window as any).storms.loading)
  // No problem at all is null, which is as good.
  expect((await page.evaluate(() => (window as any).storms.problem)) ?? '').not.toMatch(/No storm data/)
  await app.close()
})

test('a scan that is still being made appears circle by circle, with every product', async () => {
  test.setTimeout(400_000)
  const { app, page } = await launch(await freshProfile())
  await follow(page, 'KMHX')
  await page.waitForFunction(() => new Set((window as any).seen.filter((s: any) => s.live).map((s: any) => s.id)).size >= 3, undefined, { timeout: 380_000 })
  const seen = await page.evaluate(() => (window as any).seen.filter((s: any) => s.live).map((s: any) => ({ id: s.id, startMs: s.startMs, tilts: s.tilts.length })))
  console.log(JSON.stringify(seen))
  for (const s of seen) expect(s.id).toMatch(/^live\/KMHX\/\d+$/)
  const rows = await askAll(page, ASKED)
  show(rows)
  expect(rows.filter(([r]) => r.none === null).map(([r]) => r.product)).toEqual(expect.arrayContaining(['REF', 'CLEAN', 'SHEAR', 'CREF']))
  const loop = await page.evaluate(async () => {
    const { hookline, seen } = window as any
    const frames = await hookline.listFrames(3)
    const last = frames.at(-1)
    const { picture, final } = await hookline.getFrame(last.id, 'REF', 0.5, false)
    return { ids: frames.map((f: any) => f.id), keys: Object.keys(last), known: seen.some((s: any) => s.id === last.id), moment: picture?.sweep.moment ?? null, final, file: !last.id.startsWith('live/') }
  })
  expect(loop.keys.sort()).toEqual(['id', 'startMs'])
  expect(loop.known).toBe(true)
  expect(loop.final).toBe(loop.file || loop.moment === null) // Null when another circle came in between.
  expect(loop.ids[0]).toMatch(/_V\d\d$/)
  await app.close()
})

test('the switches of hurricanes and buoys work apart from each other, and stay as they were after a restart', async () => {
  const profile = await freshProfile()
  const are = async (page: Page, hurricanes: boolean, buoys: boolean) => {
    await expect(page.getByTestId('tropical')).toHaveAttribute('aria-pressed', String(hurricanes))
    await expect(page.getByTestId('buoys')).toHaveAttribute('aria-pressed', String(buoys))
  }
  const first = await launch(profile)
  await first.page.getByTestId('layers-open').click()
  await are(first.page, true, false)
  await first.page.getByTestId('tropical').click()
  await are(first.page, false, false)
  await first.page.getByTestId('buoys').click()
  await are(first.page, false, true)
  await first.app.close()
  const second = await launch(profile)
  await second.page.getByTestId('layers-open').click()
  await are(second.page, false, true)
  await second.page.getByTestId('buoys').click()
  await second.page.getByTestId('tropical').click()
  await are(second.page, true, false)
  await second.app.close()
  const third = await launch(profile)
  await third.page.getByTestId('layers-open').click()
  await are(third.page, true, false)
  await third.app.close()
})

test('the view is saved beside the site, and refused when it is not a view', async () => {
  const profile = await freshProfile()
  const { app, page } = await launch(profile)
  const view = { simple: true, panes: 8, products: ['REF', 'SRV', 'MESH'], satellite: 'IR', lightning: true, tropical: false, buoys: true, utc: false, units: { speed: 'kt', distance: 'km' } }
  const r = await page.evaluate(async (view) => {
    const { hookline } = window as any
    const refused = (p: Promise<unknown>) => p.then(() => false, () => true)
    const before = await hookline.loadView()
    await hookline.saveView(view)
    return { before, after: await hookline.loadView(), bad: await Promise.all([hookline.saveView({ ...view, panes: 3 }), hookline.saveView(null), hookline.saveView({ ...view, products: ['x'] })].map(refused)) }
  }, view)
  expect(r).toEqual({ before: null, after: view, bad: [true, true, true] })
  expect(JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8'))).toEqual({ disclaimerAccepted: true, view })
  await app.close()
})
