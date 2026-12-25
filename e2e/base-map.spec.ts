import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { colorAt, PALETTES } from '../src/core/colors'
import { countOf, KTLX, openFake } from './fake'
import { clearCache, host } from './hosts'

const HOT = colorAt(PALETTES.REF, 72)
const open = () => openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 210 } } }, { waitFor: 'made-KTLX|REF|0' })

const online = (page: Page) => page.evaluate(() => dispatchEvent(new Event('online')))
/** Light pixels: roads, borders and town names. The plain background has none. */
const lines = (app: ElectronApplication, page: Page) => countOf(app, page, [0xc5, 0xd0, 0xd5])

test('radar does not wait for a map host that never answers', async () => {
  const { app, page } = await open()
  await host(app, 'hangs')
  await clearCache(app)
  const began = Date.now()
  await page.reload()
  await page.locator('body[data-drawn="made-KTLX|REF|0"]').waitFor()
  await page.locator('body[data-ready="true"]').waitFor()
  const ms = Date.now() - began
  console.log(`radar drew ${ms} ms after a reload without the map host`)
  expect(ms).toBeLessThan(2500)
  await expect(page.getByTestId('map-notice')).toContainText(/unavailable/i)
  await app.close()
})

test('missing map tiles are noticed and fetched again', async () => {
  const { app, page } = await open()
  await host(app, 'refuses', '.pbf')
  await clearCache(app)
  await page.reload()
  await page.locator('body[data-drawn="made-KTLX|REF|0"]').waitFor()
  await expect(page.getByTestId('map-notice')).toContainText(/did not load/i)
  await host(app, 'works')
  await online(page)
  await expect(page.getByTestId('map-notice')).toBeHidden({ timeout: 15_000 })
  await expect.poll(() => lines(app, page), { timeout: 10_000 }).toBeGreaterThan(20)
  expect(await countOf(app, page, HOT)).toBeGreaterThan(50_000)
  await app.close()
})

test('the base map returns after a graphics reset while the host was away', async () => {
  const { app, page } = await open()
  await host(app, 'refuses')
  await clearCache(app)
  await page.evaluate(() => {
    const gl = document.querySelector<HTMLCanvasElement>('#view canvas')!.getContext('webgl2')!
    const loss = gl.getExtension('WEBGL_lose_context')!
    loss.loseContext()
    setTimeout(() => loss.restoreContext(), 300)
  })
  await expect(page.getByTestId('map-notice')).toContainText(/unavailable/i)
  await expect.poll(() => countOf(app, page, HOT)).toBeGreaterThan(50_000)
  await host(app, 'works')
  await online(page)
  await expect(page.getByTestId('map-notice')).toBeHidden({ timeout: 15_000 })
  await expect.poll(() => lines(app, page), { timeout: 10_000 }).toBeGreaterThan(20)
  expect(await countOf(app, page, HOT)).toBeGreaterThan(50_000)
  await app.close()
})

test('tiles that never arrive are announced for as long as they are missing', async () => {
  test.setTimeout(90_000)
  const { app, page } = await open()
  await host(app, 'hangs', '.pbf')
  await clearCache(app)
  await page.reload()
  await page.locator('body[data-drawn="made-KTLX|REF|0"]').waitFor()
  await expect(page.getByTestId('map-notice')).toContainText(/slow to load/i, { timeout: 30_000 })
  await page.waitForTimeout(5000)
  await expect(page.getByTestId('map-notice')).toContainText(/slow to load/i)
  await host(app, 'works')
  await online(page) // Without this it takes a minute: see tests/tile-watch.test.ts.
  await expect.poll(() => lines(app, page), { timeout: 15_000 }).toBeGreaterThan(20)
  await expect(page.getByTestId('map-notice')).toBeHidden()
  await app.close()
})

test('a server error on tiles is noticed, and does not make the map reload again and again', async () => {
  const { app, page } = await open()
  await app.evaluate(({ session }) => {
    const g = globalThis as any
    g.styles = 0
    g.broken = true
    session.defaultSession.webRequest.onHeadersReceived((d, done) => {
      if (d.url.includes('/styles/')) g.styles++
      done(g.broken && d.url.includes('openfreemap') && d.url.includes('.pbf') ? { statusLine: 'HTTP/1.1 503 Busy', responseHeaders: d.responseHeaders } : {})
    })
  })
  await clearCache(app)
  await page.reload()
  await expect(page.getByTestId('map-notice')).toContainText(/did not load/i)
  await page.waitForTimeout(8000)
  expect(await app.evaluate(() => (globalThis as any).styles)).toBeLessThanOrEqual(1)
  await app.evaluate(() => { (globalThis as any).broken = false })
  await clearCache(app)
  await online(page)
  await expect(page.getByTestId('map-notice')).toBeHidden({ timeout: 15_000 })
  await expect.poll(() => lines(app, page), { timeout: 10_000 }).toBeGreaterThan(20)
  await app.close()
})

test('the base map is asked for again every 30 seconds', async () => {
  test.setTimeout(90_000)
  const { app, page } = await open()
  await host(app, 'refuses')
  await clearCache(app)
  await page.reload()
  await expect(page.getByTestId('map-notice')).toContainText(/unavailable/i)
  await host(app, 'works')
  await expect(page.getByTestId('map-notice')).toBeHidden({ timeout: 45_000 })
  await expect.poll(() => lines(app, page), { timeout: 10_000 }).toBeGreaterThan(20)
  await app.close()
})
