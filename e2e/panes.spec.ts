import { expect, test, type Page } from '@playwright/test'
import { colorOf, type Alert } from '../src/core/alerts'
import { colorAt, PALETTES } from '../src/core/colors'
import type { Product } from '../src/core/types'
import type { Storm } from '../src/shared/api'
import { asked, countOf, drawn, KTLX, openFake, pick, pixelsOf, saved, scanInfo, sendStatus, sendStorms, setFeed, setSize, type FakeFeed, setPanes, setSimple } from './fake'
import { pixelOf } from './launch'

const EIGHT: Product[] = ['REF', 'CLEAN', 'RHO', 'ZDR', 'SRV', 'ROTATION', 'MESHMAX', 'CLASS']
const HOT = colorAt(PALETTES.REF, 72)
const storm: Storm = {
  id: 'A1', lat: 35.2, lon: -97.6, movement: { fromDeg: 225, knots: 30 }, forecast: [],
  details: { tvs: false, hail: { chance: 0, severeChance: 0, maxInches: 0, under: false }, vil: 5, maxDbz: 55, topKft: 30 },
}
const open = (panes: 1 | 2 | 4 | 8, more: Partial<FakeFeed> = {}, products = EIGHT) =>
  openFake({
    sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 210 } }, view: { panes, products },
    answers: { RHO: { code: 299, scale: 300, offset: 2 }, CLASS: { code: 60, scale: 10, offset: 0 } }, ...more,
  }, { waitFor: 'made-KTLX|REF|0' })
const boxes = async (page: Page, count: number) =>
  Promise.all(Array.from({ length: count }, async (_, i) => (await page.getByTestId(`pane-${i}`).boundingBox())!))

test('two, four and eight maps, each with its own product, and the choice is kept', async () => {
  const { app, page, errors } = await open(1)
  for (const [count, columns] of [[2, 2], [4, 2], [8, 4]] as const) {
    await setPanes(page, count)
    await expect(page.locator('[data-testid^="pane-"]')).toHaveCount(count)
    const all = await boxes(page, count)
    expect(new Set(all.map((b) => Math.round(b.x))).size).toBe(columns)
    expect(new Set(all.map((b) => Math.round(b.y))).size).toBe(count / columns)
  }
  await sendStorms(app, { site: 'KTLX', storms: [storm] })
  for (const [i, product] of EIGHT.entries()) await drawn(page, i, `made-KTLX|${product}|0`)
  // Each map has only its own colors.
  expect(await countOf(app, page, HOT, 0)).toBeGreaterThan(5000)
  for (const i of [1, 2, 7]) expect(await countOf(app, page, HOT, i)).toBe(0)
  expect(await countOf(app, page, colorAt(PALETTES.CLASS, 6), 7)).toBeGreaterThan(5000)
  // Another map is chosen by clicking on it, or on its name, and the buttons change that one.
  await page.getByTestId('heading-2').click()
  await expect(page.getByTestId('heading-2')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('product-RHO')).toHaveAttribute('aria-pressed', 'true')
  await pick(page, 'VIL')
  await drawn(page, 2, 'made-KTLX|VIL|0')
  await expect(page.getByTestId('pane-0')).toHaveAttribute('data-drawn', 'made-KTLX|REF|0')
  expect((await saved(app)).at(-1)).toEqual({ simple: false, panes: 8, products: EIGHT.with(2, 'VIL'), satellite: null, lightning: false, tropical: true, buoys: false, utc: false, units: { speed: 'mph', distance: 'mi' } })
  expect(errors).toEqual([])
  await app.close()
})

test('the same picture is asked for once, however many maps show it', async () => {
  const { app, page } = await open(4, {}, ['REF', 'REF', 'CLEAN', 'SRV', 'REF', 'REF', 'REF', 'REF'])
  await sendStorms(app, { site: 'KTLX', storms: [storm] })
  await drawn(page, 1, 'made-KTLX|REF|0')
  await drawn(page, 3, 'made-KTLX|SRV|0')
  expect((await asked(app)).sort()).toEqual(['made-KTLX CLEAN tilt 0', 'made-KTLX REF tilt 0'])
  await app.close()
})

test('every map tells its value at the same place, and they move together', async () => {
  const { app, page } = await open(8)
  await drawn(page, 7, 'made-KTLX|CLASS|0')
  const all = await boxes(page, 8)
  const at = async (pane: number, x: number, y: number) => {
    await page.mouse.move(all[pane]!.x + x, all[pane]!.y + y)
    await expect(page.getByTestId('reading-0')).toHaveText('72.0 dBZ')
    return page.getByTestId('readout').textContent()
  }
  const from0 = await at(0, 120, 120)
  await expect(page.getByTestId('reading-7')).toHaveText('Rain')
  // The cross lies at the same place in all others, and not under the pointer itself.
  for (let i = 0; i < 8; i++) {
    const cross = page.getByTestId(`pane-${i}`).locator('> i')
    if (i === 0) { await expect(cross).toBeHidden(); continue }
    const c = (await cross.boundingBox())!
    expect(Math.abs(c.x + c.width / 2 - all[i]!.x - 120)).toBeLessThan(1.5)
    expect(Math.abs(c.y + c.height / 2 - all[i]!.y - 120)).toBeLessThan(1.5)
  }
  expect(await at(5, 120, 120)).toBe(from0) // Whichever map it points at.
  // A drag that begins in one map and goes on over the next moves all of them.
  await page.mouse.down()
  await page.mouse.move(all[5]!.x + 60, all[5]!.y + 120, { steps: 5 })
  await page.waitForTimeout(300) // Let go of a still map, so that it does not glide on.
  await page.mouse.up()
  await expect(page.getByTestId('heading-5')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('heading-0').click()
  expect(await at(3, 60, 120)).toBe(from0)
  await app.close()
})

test('warnings, storms, sites and the notice stay with several maps', async () => {
  const warning: Alert = {
    id: 'w', event: 'w', replaces: [], kind: 'tornado', title: 'tornado title', area: 'Some County, OK', facts: [], text: 'Text.', instruction: '', sender: 'NWS Norman OK',
    sentMs: Date.now() - 60_000, endsMs: Date.now() + 25 * 60_000, rings: [[[-97, 35.5], [-96.4, 35.5], [-96.4, 36.1], [-97, 36.1], [-97, 35.5]]],
  }
  const { app, page } = await open(4, { alerts: [warning] })
  await sendStorms(app, { site: 'KTLX', storms: [storm] })
  await expect(page.getByTestId('experimental')).toBeVisible()
  const all = await boxes(page, 4)
  const stage = (await page.locator('#map').boundingBox())!
  const zoom = 7 + Math.log2(Math.min(all[0]!.width, all[0]!.height) / Math.min(stage.width, stage.height))
  const red = colorOf('tornado').match(/\w\w/g)!.map((h) => parseInt(h, 16))
  for (const pane of [0, 3, 1]) {
    await expect.poll(() => countOf(app, page, red, pane)).toBeGreaterThan(60)
    const click = async (lon: number, lat: number) => {
      const p = pixelOf(lon, lat, { center: [KTLX.lon, KTLX.lat], zoom }, all[pane]!.width, all[pane]!.height)
      await page.mouse.click(all[pane]!.x + p.x, all[pane]!.y + p.y)
    }
    await click(-96.7, 35.8)
    await expect(page.getByTestId('alerts')).toContainText('tornado title')
    await page.keyboard.press('Escape')
    await click(storm.lon, storm.lat)
    await expect(page.getByTestId('storms')).toContainText('A1')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('storms')).toBeHidden()
  }
  await app.close()
})

test('one map without a picture leaves the others alone', async () => {
  const { app, page } = await open(4, { answers: { CLEAN: { none: 'No wind today.' }, RHO: { fails: true }, ZDR: { delayMs: 4000 } } })
  await expect(page.getByTestId('message-1')).toHaveText('No wind today.')
  await expect(page.getByTestId('message-2')).toHaveText('Could not load this picture. Trying again.')
  await expect(page.getByTestId('message-3')).toHaveText('Loading')
  await expect(page.getByTestId('message-0')).toBeHidden()
  await drawn(page, 3, 'made-KTLX|ZDR|0')
  await app.close()
})

test('several maps play the loop at the same moment', async () => {
  const past = [{ minutesOld: 20, code: 100 }, { minutesOld: 15, code: 120 }, { minutesOld: 10, code: 140 }, { minutesOld: 5, code: 210 }]
  const { app, page, errors } = await open(4, { past, answers: {} }, ['REF', 'CLEAN', 'ZDR', 'MESHMAX', 'REF', 'REF', 'REF', 'REF'])
  await page.getByTestId('loop-play').click()
  await expect.poll(async () => (await asked(app)).filter((a) => a.startsWith('past-')).length, { timeout: 15_000 }).toBe(12)
  await page.getByTestId('loop-play').click()
  for (let k = 0; k < 4; k++) {
    await page.keyboard.press('ArrowLeft')
    await page.waitForTimeout(150)
    const ids = await page.locator('[data-testid^="pane-"]').evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset['drawn']!.split('|')[0]))
    expect(new Set(ids).size).toBe(1)
  }
  expect(errors).toEqual([])
  await app.close()
})

test('several maps come back after the graphics context is lost', async () => {
  const { app, page } = await open(4)
  await drawn(page, 3, 'made-KTLX|ZDR|0')
  await page.evaluate(async () => {
    const gl = document.querySelector<HTMLCanvasElement>('#view canvas')!.getContext('webgl2')!
    const ext = gl.getExtension('WEBGL_lose_context')!
    ext.loseContext()
    await new Promise((done) => setTimeout(done, 300))
    ext.restoreContext()
  })
  await page.waitForTimeout(1500)
  expect(await countOf(app, page, HOT, 0)).toBeGreaterThan(5000)
  expect(await countOf(app, page, HOT, 1)).toBe(0)
  await app.close()
})

test('several maps copy the map into memory that is made once for a size, and it stays in place at every size', async () => {
  const [west, east, south, north] = [-97, -96.4, 35.5, 36.1]
  const warning: Alert = {
    id: 'w', event: 'w', replaces: [], kind: 'tornado', title: 'tornado title', area: 'Some County, OK', facts: [], text: 'Text.', instruction: '', sender: 'NWS Norman OK',
    sentMs: Date.now() - 60_000, endsMs: Date.now() + 25 * 60_000, rings: [[[west, south], [east, south], [east, north], [west, north], [west, south]]],
  }
  const { app, page } = await open(4, { alerts: [warning] })
  await drawn(page, 3, 'made-KTLX|ZDR|0')
  // Counts how the map's graphics are asked to copy what was drawn: into a texture that is made in the same step, or into one that is there.
  await page.evaluate(() => {
    const gl = document.querySelector<HTMLCanvasElement>('#view canvas')!.getContext('webgl2')!
    const seen = { remade: 0, copied: 0, made: 0 }
    const calls = gl as unknown as Record<string, (...given: unknown[]) => unknown>
    const count = (name: string, counts: (given: unknown[]) => keyof typeof seen | null) => {
      const call = calls[name]!
      calls[name] = function (this: unknown, ...given: unknown[]) {
        const which = counts(given)
        if (which) seen[which]++
        return call.apply(this, given)
      }
    }
    count('copyTexImage2D', () => 'remade')
    count('copyTexSubImage2D', () => 'copied')
    count('texImage2D', (given) => (given[8] === null && given[3] === gl.drawingBufferWidth && given[4] === gl.drawingBufferHeight ? 'made' : null))
    Object.assign(window, { seen })
  })
  const seen = () => page.evaluate(() => ({ ...(window as unknown as { seen: { remade: number; copied: number; made: number } }).seen }))
  const smaller = async (count: number) => {
    const all = await boxes(page, count)
    const stage = (await page.locator('#map').boundingBox())!
    return Math.log2(Math.min(all[0]!.width, all[0]!.height) / Math.min(stage.width, stage.height))
  }
  const red = colorOf('tornado').match(/\w\w/g)!.map((h) => parseInt(h, 16))
  /** How far the outline of the warning is from where it belongs, in pixels, in the worst of these maps. */
  const off = async (count: number, zoom: number, panes: number[]) => {
    const all = await boxes(page, count)
    const { pixels, box } = await pixelsOf(app, page, red)
    return Math.max(...panes.map((pane) => {
      const { x, y, width, height } = all[pane]!
      const mine = pixels.map(([px, py]) => [px + box.x - x, py + box.y - y] as const).filter(([px, py]) => px >= 0 && px < width && py >= 0 && py < height)
      if (mine.length === 0) return Infinity
      const view = { center: [KTLX.lon, KTLX.lat] as [number, number], zoom }
      const [from, to] = [pixelOf(west, north, view, width, height), pixelOf(east, south, view, width, height)]
      const [xs, ys] = [mine.map(([px]) => px), mine.map(([, py]) => py)]
      return Math.max(Math.abs(Math.min(...xs) - from.x), Math.abs(Math.max(...xs) - to.x), Math.abs(Math.min(...ys) - from.y), Math.abs(Math.max(...ys) - to.y))
    }))
  }
  let zoom = 7 + await smaller(4)
  await expect.poll(() => off(4, zoom, [1, 3])).toBeLessThan(4)
  // A smaller window: the memory is made anew, for both pictures, and the map is still in its place.
  await setSize(app, 900, 600)
  await expect.poll(async () => (await seen()).made).toBeGreaterThanOrEqual(2)
  await expect.poll(() => off(4, zoom, [1, 3])).toBeLessThan(4)
  // More maps are smaller ones, which is another size again.
  const four = await smaller(4)
  await setPanes(page, 8)
  await drawn(page, 7, 'made-KTLX|CLASS|0')
  zoom += await smaller(8) - four
  await expect.poll(() => off(8, zoom, [1, 7])).toBeLessThan(4)
  // From here on the size stays. Moving the map makes nothing new: every frame copies into what is there.
  const before = await seen()
  const all = await boxes(page, 8)
  await page.mouse.move(all[2]!.x + 100, all[2]!.y + 100)
  await page.mouse.down()
  await page.mouse.move(all[2]!.x + 160, all[2]!.y + 130, { steps: 8 })
  await page.waitForTimeout(300) // Let go of a still map, so that it does not glide on.
  await page.mouse.up()
  const after = await seen()
  expect(after.copied).toBeGreaterThan(before.copied)
  expect(after.made).toBe(before.made)
  expect(after.remade).toBe(0)
  await app.close()
})

test('eight headings can be read at every window size', async () => {
  const { app, page } = await open(8)
  await sendStorms(app, { site: 'KTLX', storms: [storm] })
  await drawn(page, 7, 'made-KTLX|CLASS|0')
  for (const [width, height] of [[1440, 900], [1280, 800], [900, 600]] as const) {
    await setSize(app, width, height)
    for (const simple of [false, true]) {
      await setSimple(page, simple)
      await page.waitForTimeout(400)
      const wrong = await page.evaluate(() => {
        const cut = [...document.querySelectorAll<HTMLElement>('[data-testid^="heading-"], [data-testid^="heading-"] *, #bar > *, #status > *')]
          .filter((e) => e.getClientRects().length > 0 && (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline' || e.getBoundingClientRect().right > innerWidth))
        const foot = [...document.querySelectorAll('#bar > *, #status > *, .heading, .legend')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0)
        const over = foot.some((a, i) => foot.some((b, j) => i < j && a.left < b.right && b.left < a.right && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5))
        return { cut: cut.map((e) => e.textContent), over }
      })
      expect({ width, simple, ...wrong }).toEqual({ width, simple, cut: [], over: false })
      const heads = await Promise.all(Array.from({ length: 8 }, async (_, i) => (await page.getByTestId(`heading-${i}`).boundingBox())!.height))
      expect(Math.max(...heads)).toBeLessThan(80)
    }
  }
  await app.close()
})

test('a stale picture is marked on its own map, and its age is right as soon as it is chosen', async () => {
  const { app, page } = await open(2, { answers: { ROTATION: { code: 30, minutesOld: 95.5 } } }, ['REF', 'ROTATION', ...EIGHT.slice(2)])
  await drawn(page, 1, 'made-KTLX|ROTATION|0')
  await expect(page.getByTestId('heading-1')).toContainText('STALE: 1 h 35 min old')
  await expect(page.getByTestId('heading-1').locator('[data-level="stale"]')).toBeVisible()
  await expect(page.getByTestId('heading-0')).not.toContainText('old')
  await page.getByTestId('heading-1').click()
  expect(await page.getByTestId('scan-age').textContent()).toBe('STALE: 1 h 35 min old') // At once.
  await page.getByTestId('heading-0').click()
  expect(await page.getByTestId('scan-age').textContent()).toBe('1 min old')
  // It goes stale while nothing newer comes.
  await setFeed(app, { scans: { KTLX: { code: 210 }, 'KTLX-2': { code: 210, minutesOld: 19.85 } } })
  await sendStatus(app, { site: 'KTLX', scan: { ...scanInfo('KTLX'), id: 'made-KTLX-2' } })
  await drawn(page, 0, 'made-KTLX-2|REF|0')
  await expect(page.getByTestId('heading-0')).not.toContainText('old')
  await expect(page.getByTestId('heading-0')).toContainText('STALE: 20 min old', { timeout: 12_000 })
  await app.close()
})
