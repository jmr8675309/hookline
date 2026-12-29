import { expect, test } from '@playwright/test'
import { COAST_KINDS, STRENGTHS, type TropicalStorm } from '../src/core/tropical'
import { countOf, KTLX, openFake, pixelsOf, saved, sendTropical, setPanes, setSimple, setUnit, watched, type FakeFeed } from './fake'
import { pixelOf } from './launch'

const HOUR = 3_600_000
/** A storm that never was, over the radar of the tests. */
const storm = (more: Partial<TropicalStorm> = {}): TropicalStorm => ({
  id: 'al992099', name: 'Test', type: 'HU', windKt: 100, pressureMb: 950, lat: 34.6, lon: -98.2, move: { towardDeg: 45, ms: 4.4704 }, asOfMs: Date.now() - HOUR, advisory: '7A', forecastLate: false,
  forecast: {
    advisory: '7', issuedMs: Date.now() - 2 * HOUR, fullName: 'Hurricane Test',
    cone: [[[[-98.6, 34.2], [-98.6, 35.6], [-95.6, 36.6], [-95.6, 34.8], [-98.6, 34.2]]]], track: [[[-98.2, 34.6], [-97, 35.2]]],
    points: [{ hours: 12, timeMs: Date.now() + 10 * HOUR, lat: 35.2, lon: -97, windKt: 50, strength: 'S' }],
    coast: [{ kind: 'HWR', lines: [[[-99, 34], [-99, 36]]] }],
  },
  ...more,
})
const rgb = (hex: string) => hex.match(/\w\w/g)!.map((h) => parseInt(h, 16))
const WARNING = rgb(COAST_KINDS[0]!.color)
const [STORM, MAJOR] = [rgb(STRENGTHS[1]!.color), rgb(STRENGTHS[3]!.color)]
const open = (more: Partial<FakeFeed> = {}) => openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 0 } }, tropical: [storm()], ...more }, { waitFor: 'made-KTLX|REF|0' })

test('a cone, its points and the coast are drawn where they are, and a click on the storm says all about it', async () => {
  const { app, page, errors } = await open()
  const box = (await page.locator('#map').boundingBox())!
  const at = (lon: number, lat: number) => pixelOf(lon, lat, { center: [KTLX.lon, KTLX.lat], zoom: 7 }, box.width, box.height)
  await expect.poll(async () => (await pixelsOf(app, page, WARNING)).pixels.length).toBeGreaterThan(200)
  const line = at(-99, 35)
  for (const [x] of (await pixelsOf(app, page, WARNING)).pixels) expect(Math.abs(x - line.x)).toBeLessThan(5)
  for (const [color, lon, lat] of [[STORM, -97, 35.2], [MAJOR, -98.2, 34.6]] as const) {
    const { pixels } = await pixelsOf(app, page, color)
    expect(pixels.length).toBeGreaterThan(50)
    for (const [x, y] of pixels) expect(Math.hypot(x - at(lon, lat).x, y - at(lon, lat).y)).toBeLessThan(13)
  }
  await expect(page.getByTestId('tropical-notice')).toBeHidden()
  const center = at(-98.2, 34.6)
  await page.mouse.click(box.x + center.x, box.y + center.y)
  const panel = page.getByTestId('hurricanes')
  await expect(panel).toContainText('Hurricane Test')
  await expect(panel).toContainText('Category 3, winds up to 115 mph')
  await expect(panel).toContainText('Moving toward 45° at 10 mph')
  await expect(panel).toContainText('Hurricane Warning')
  await expect(panel).toContainText('National Hurricane Center, advisory 7')
  await expect(panel).toContainText('does not show how large the storm is')
  await setUnit(page, 'speed-kt')
  await expect(panel).toContainText('winds up to 100 kt')
  await setSimple(page, true)
  await expect(panel).toContainText('Moving northeast at 10 mph')
  await expect(panel).not.toContainText('950 mb')
  // Only one panel at a time.
  await page.getByTestId('alerts-open').click()
  await expect(panel).toBeHidden()
  expect(errors).toEqual([])
  await app.close()
})

test('Hurricanes under Layers says what there is, goes to a storm, and takes all of it off the map', async () => {
  const { app, page } = await open()
  await page.getByTestId('layers-open').click()
  await expect(page.getByTestId('tropical')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('tropical-item').click()
  await expect(page.getByTestId('hurricanes')).toBeVisible()
  await expect(page.locator('#layers')).toBeHidden()
  await setPanes(page, 4)
  for (let i = 0; i < 4; i++) await expect.poll(() => countOf(app, page, WARNING, i)).toBeGreaterThan(100)
  await page.getByTestId('layers-open').click()
  await page.getByTestId('tropical').click()
  await expect(page.getByTestId('tropical-now')).toBeHidden()
  await expect(page.getByTestId('hurricanes')).toBeHidden()
  await page.keyboard.press('Escape')
  await expect.poll(() => countOf(app, page, WARNING)).toBe(0)
  expect((await saved(app)).at(-1)).toMatchObject({ tropical: false })
  expect(await watched(app)).toEqual([true, false])
  await app.close()
})

test('no storms, old data and storms that cannot be read are each said in words', async () => {
  const { app, page } = await open({ tropical: [] })
  const notice = page.getByTestId('tropical-notice')
  await expect(notice).toBeHidden()
  await page.getByTestId('layers-open').click()
  await expect(page.getByTestId('tropical-help')).toContainText('No active hurricanes or tropical storms')
  await sendTropical(app, { unread: 1 })
  await expect(page.getByTestId('tropical-help')).not.toContainText('No active')
  await expect(notice).toContainText('1 more active storm could not be read')
  await sendTropical(app, { storms: [storm()], agoMs: 40 * 60_000, failed: true })
  await expect(notice).toHaveText('Hurricanes were last updated 40 min ago. Newer forecasts may be missing.')
  await sendTropical(app, { storms: [storm({ forecastLate: true })] })
  await expect(notice).toContainText('the newest forecast could not be loaded. The cone on the map is from')
  await sendTropical(app, { storms: [storm({ forecast: { ...storm().forecast!, issuedMs: Date.now() - 12 * HOUR } })] })
  await expect(notice).toContainText('Hurricane Test: the cone on the map is old')
  await app.close()
})

test('over a past scan it says that the hurricanes are those of now', async () => {
  const past = [{ minutesOld: 60, code: 120 }, { minutesOld: 1, code: 0 }]
  const { app, page } = await open({ past })
  await page.keyboard.press(',')
  await expect(page.getByTestId('tropical-notice')).toHaveText('Hurricanes are shown as they are now, not at the time of the past scan on the map.')
  await page.keyboard.press('n')
  await expect(page.getByTestId('tropical-notice')).toBeHidden()
  await app.close()
})
