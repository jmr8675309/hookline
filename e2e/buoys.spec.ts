import { expect, test } from '@playwright/test'
import type { Buoy } from '../src/core/buoys'
import { countOf, KTLX, openFake, pixelsOf, saved, sendBuoys, setPanes, setSimple, setUnit, type FakeFeed } from './fake'
import { pixelOf } from './launch'

const MIN = 60_000
const BLUE = [0x4a, 0xa8, 0xff]
/** A buoy that never was, near the radar of the tests. */
const buoy = (more: Partial<Buoy> = {}): Buoy => ({
  id: '99999', name: 'TEST - 9 NM South of Nowhere', owner: 'Test Owner', type: 'buoy', lat: 34.6, lon: -98.2, timeMs: Date.now() - 10 * MIN,
  wind: { ms: 10, gustMs: 13, fromDeg: 315, timeMs: Date.now() - 10 * MIN }, waves: { m: 1.2, periodS: 5, averageS: 4.2, fromDeg: 225, timeMs: Date.now() - 40 * MIN },
  pressureMb: { value: 1014.7, timeMs: Date.now() - 10 * MIN }, trendMb: { value: -1.4, timeMs: Date.now() - 10 * MIN }, airC: { value: 14.6, timeMs: Date.now() - 10 * MIN }, waterC: { value: 20.5, timeMs: Date.now() - 10 * MIN },
  dewC: { value: 6.4, timeMs: Date.now() - 10 * MIN }, visibilityNmi: null, tideFt: null, ...more,
})
const open = async (more: Partial<FakeFeed> = {}) => {
  const opened = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 0 } }, buoys: [buoy()], ...more }, { waitFor: 'made-KTLX|REF|0' })
  await opened.page.getByTestId('layers-open').click()
  await expect(opened.page.getByTestId('buoys')).toHaveAttribute('aria-pressed', 'false')
  await opened.page.getByTestId('buoys').click()
  return opened
}

test('Buoys under Layers draws them where they are, and a click on one says its readings', async () => {
  const { app, page, errors } = await open()
  await expect(page.getByTestId('buoys-now')).toContainText('Great Lakes: 1. Coastal stations, which show when you zoom in: 0.')
  await expect(page.getByTestId('buoys-now')).toContainText("NOAA's National Data Buoy Center")
  await page.keyboard.press('Escape')
  const box = (await page.locator('#map').boundingBox())!
  const at = pixelOf(-98.2, 34.6, { center: [KTLX.lon, KTLX.lat], zoom: 7 }, box.width, box.height)
  await expect.poll(async () => (await pixelsOf(app, page, BLUE)).pixels.length).toBeGreaterThan(30)
  for (const [x, y] of (await pixelsOf(app, page, BLUE)).pixels) expect(Math.hypot(x - at.x, y - at.y)).toBeLessThan(8)
  await page.mouse.click(box.x + at.x, box.y + at.y)
  const panel = page.getByTestId('buoy-panel')
  await expect(panel).toContainText('TEST - 9 NM South of Nowhere')
  await setSimple(page, true)
  for (const words of ['22 mph from the northwest', '29 mph', '3.9 ft from the southwest', '5 seconds', '69 °F', '58 °F', '1014.7 mb', 'Down 1.4 mb', 'Owner: Test Owner']) await expect(panel).toContainText(words)
  // The waves are half an hour older than the rest, and only they say their own time.
  await expect(panel.locator('li small')).toHaveCount(2)
  await expect(panel).not.toContainText('Dew point')
  await setSimple(page, false)
  await setUnit(page, 'speed-kt')
  await setUnit(page, 'distance-km')
  for (const words of ['from 315° at 19 kt', '1.2 m from 225°', '20.5 °C', 'Dew point']) await expect(panel).toContainText(words)
  // Only one panel at a time.
  await page.getByTestId('alerts-open').click()
  await expect(panel).toBeHidden()
  expect(errors).toEqual([])
  await app.close()
})

test('buoys are on every map, and switching them off takes all of it away and is kept', async () => {
  const { app, page } = await open()
  await page.keyboard.press('Escape')
  await setPanes(page, 4)
  for (let i = 0; i < 4; i++) await expect.poll(() => countOf(app, page, BLUE, i)).toBeGreaterThan(15)
  expect((await saved(app)).at(-1)).toMatchObject({ buoys: true })
  await page.getByTestId('layers-open').click()
  await page.getByTestId('buoys').click()
  await expect(page.getByTestId('buoys-now')).toBeHidden()
  await page.keyboard.press('Escape')
  await expect.poll(() => countOf(app, page, BLUE)).toBe(0)
  expect((await saved(app)).at(-1)).toMatchObject({ buoys: false })
  await app.close()
})

test('late readings and a past scan are each said in words', async () => {
  const { app, page } = await open({ past: [{ minutesOld: 60, code: 120 }, { minutesOld: 1, code: 0 }] })
  await page.keyboard.press('Escape')
  const notice = page.getByTestId('buoy-notice')
  await expect(notice).toBeHidden()
  await sendBuoys(app, { buoys: [buoy()], agoMs: 45 * MIN, failed: true })
  await expect(notice).toHaveText('Buoys were last updated 45 min ago. Newer readings are missing.')
  await sendBuoys(app, { buoys: [buoy()] })
  await expect(notice).toBeHidden()
  await page.keyboard.press(',')
  await expect(notice).toHaveText('Buoys are shown as they are now, not at the time of the past scan on the map.')
  await app.close()
})
