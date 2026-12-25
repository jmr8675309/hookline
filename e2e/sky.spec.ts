import { expect, test } from '@playwright/test'
import { colorAt, PALETTES } from '../src/core/colors'
import { scanAngles } from '../src/core/fixed-grid'
import { SATELLITE_PALETTES } from '../src/core/satellite-colors'
import { asked, changeAnswer, countOf, drawn, KTLX, KVNX, openFake, pick, pixelsOf, saved, setPanes, type FakeFeed } from './fake'
import { pixelOf } from './launch'

const view = { lonDeg: -75, heightM: 35786023, equatorM: 6378137, poleM: 6356752.31414, sweep: 'x' as const }
const HOT = colorAt(PALETTES.REF, 72)
/** -50 degrees everywhere, on a grid like the real one, wide enough for the whole window. */
const COLD = colorAt(SATELLITE_PALETTES.IR, -50)
const middle = scanAngles(view, KTLX)!
const step = 0.000056
const image = { band: 'IR' as const, satellite: 'GOES-19', view, dx: step, dy: -step, cols: 1000, rows: 1000, x0: middle.x - 500 * step, y0: middle.y + 500 * step, scale: 10, offset: 1000, code: 500 }
/** Echo in the eastern half only. */
const half = { code: 210, lit: { rows: Array.from({ length: 180 }, (_, i) => i), gates: Array.from({ length: 1000 }, (_, i) => i) } }
const open = (more: Partial<FakeFeed> = {}) => openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: half }, sky: { image, flashes: [] }, ...more }, { waitFor: 'made-KTLX|REF|0' })

test('a satellite picture lies beneath the radar on every map, says its time and value, and is remembered', async () => {
  const { app, page, errors } = await open()
  expect((await asked(app)).filter((a) => a.startsWith('sky'))).toEqual([]) // Nothing is loaded unasked.
  await page.waitForLoadState('networkidle') // Roads and names cover some of the radar.
  const hot = await countOf(app, page, HOT)
  await page.getByTestId('layers-open').click()
  await page.getByTestId('satellite-IR').click()
  await expect(page.getByTestId('heading-0')).toContainText('over infrared')
  await expect(page.getByTestId('satellite-help')).toContainText('NOAA GOES')
  await page.keyboard.press('Escape')
  await expect.poll(() => countOf(app, page, COLD)).toBeGreaterThan(100_000)
  expect(await countOf(app, page, HOT)).toBeGreaterThan(hot * 0.95) // The radar stays on top.
  const box = (await page.locator('#map').boundingBox())!
  await page.mouse.move(box.x + 200, box.y + box.height / 2)
  await expect(page.getByTestId('readout')).toContainText('Likely cloud top -50 °C')
  expect((await saved(app)).at(-1)).toMatchObject({ satellite: 'IR', lightning: false })
  await setPanes(page, 4)
  for (let i = 0; i < 4; i++) {
    await expect(page.getByTestId(`heading-${i}`)).toContainText('over infrared')
    await expect.poll(() => countOf(app, page, COLD, i)).toBeGreaterThan(10_000)
  }
  await page.getByTestId('layers-open').click()
  await page.getByTestId('satellite-OFF').click()
  await page.keyboard.press('Escape')
  await expect.poll(() => countOf(app, page, COLD)).toBe(0)
  await expect(page.getByTestId('heading-0')).not.toContainText('infrared')
  expect(errors).toEqual([])
  await app.close()
})

test('lightning is drawn where it was seen, and says so when nothing looks for it', async () => {
  const flash = { lat: 35.9, lon: -98.6, minutesOld: 0 }
  const { app, page } = await open({ sky: { flashes: [flash] }, view: { lightning: true } })
  const box = (await page.locator('#map').boundingBox())!
  const p = pixelOf(flash.lon, flash.lat, { center: [KTLX.lon, KTLX.lat], zoom: 7 }, box.width, box.height)
  await expect.poll(async () => (await pixelsOf(app, page, [255, 242, 0])).pixels.length).toBeGreaterThan(5)
  const { pixels } = await pixelsOf(app, page, [255, 242, 0])
  for (const [x, y] of pixels) expect(Math.hypot(x - p.x, y - p.y)).toBeLessThan(6)
  await app.evaluate(() => { (globalThis as any).feed.sky.flashes = null })
  await page.reload()
  await expect(page.getByTestId('sky-notice')).toHaveText('The satellites do not watch for lightning here.')
  await app.close()
})

test('no satellite picture is a sentence, trouble is said, and the radar stays', async () => {
  const none = 'It is dark there.'
  const { app, page } = await open({ sky: { none }, view: { satellite: 'VISIBLE' } })
  await expect(page.getByTestId('sky-notice')).toHaveText(none)
  expect(await countOf(app, page, HOT)).toBeGreaterThan(50_000)
  await app.evaluate(() => { (globalThis as any).feed.sky = { fails: true } })
  await page.reload()
  await expect(page.getByTestId('sky-notice')).toHaveText('Could not load the satellite picture. Trying again.')
  await page.locator('body[data-drawn="made-KTLX|REF|0"]').waitFor()
  await app.close()
})

test('a past scan gets the satellite picture of its own time', async () => {
  const past = [{ minutesOld: 60, code: 120 }, { minutesOld: 1, code: 210 }]
  const { app, page } = await open({ past, view: { satellite: 'IR' } })
  await page.keyboard.press(',')
  await drawn(page, 0, 'past-0|REF|loop').catch(() => {})
  await expect(page.getByTestId('scan-age')).toContainText('PAST')
  await expect.poll(async () => {
    const at = Number((await asked(app)).filter((a) => a.startsWith('sky IR ')).at(-1)!.split(' ')[2])
    return Math.round((Date.now() - at) / 60_000)
  }).toBeGreaterThanOrEqual(60)
  const shown = (await page.getByTestId('heading-0').innerText()).split(' · ').find((part) => part.startsWith('over infrared '))
  // The picture is from 62 minutes ago, give or take two. Its time is written as this computer writes one, with the
  // zone: "7:58 PM EST" in US English, "19:58 MEZ" in German. In the hour after midnight the picture is from
  // yesterday, and the heading then leads with the date: "Dec 24, 11:58 PM EST" or "24. Dez., 23:58 MEZ".
  const wanted = await page.evaluate(() => {
    const zone = (ms: number) => new Intl.DateTimeFormat([], { timeZoneName: 'short' }).formatToParts(ms).find((p) => p.type === 'timeZoneName')!.value
    const written = (ms: number, nowMs: number) => {
      const [then, now] = [new Date(ms), new Date(nowMs)]
      const date = then.toDateString() === now.toDateString() ? '' : `${then.toLocaleDateString([], { month: 'short', day: 'numeric' })}, `
      return `over infrared ${date}${then.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} ${zone(ms)}`
    }
    const now = Date.now()
    // The heading was written a moment ago, which may have been before midnight.
    return [...new Set([64, 63, 62, 61, 60].flatMap((old) => [now, now - 60_000].map((then) => written(now - old * 60_000, then))))]
  })
  expect(wanted).toContain(shown)
  await app.close()
})

test('at a start and after a change of site, satellite and lightning come at once, for the right site', async () => {
  const { app, page } = await open({ sites: [KTLX, KVNX], scans: { KTLX: half, KVNX: half }, view: { satellite: 'IR', lightning: true } })
  await expect(page.getByTestId('heading-0')).toContainText('over infrared')
  await expect(page.getByTestId('sky-notice')).toBeHidden()
  const box = (await page.locator('#map').boundingBox())!
  const p = pixelOf(KVNX.lon, KVNX.lat, { center: [KTLX.lon, KTLX.lat], zoom: 7 }, box.width, box.height)
  await page.mouse.click(box.x + p.x, box.y + p.y)
  await page.locator('body[data-drawn="made-KVNX|REF|0"]').waitFor()
  await expect(page.getByTestId('heading-0')).toContainText('over infrared')
  await expect(page.getByTestId('sky-notice')).toBeHidden()
  await app.close()
})

test('a past scan without a picture keeps the sky of its own time', async () => {
  const past = [{ minutesOld: 60, code: 120 }, { minutesOld: 1, code: 210 }]
  const { app, page } = await open({ past, view: { satellite: 'IR' } })
  await page.keyboard.press(',')
  await expect(page.getByTestId('scan-age')).toContainText('PAST')
  // What the heading says of the satellite: the clock time of its picture.
  const over = async () => (await page.getByTestId('heading-0').innerText()).match(/over infrared [^·]*/)?.[0].trim()
  const then = await page.evaluate((ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric' }), Date.now() - 62 * 60_000)
  await expect.poll(over).toContain(then.split(/\s/)[0] + ':')
  const before = await over()
  await pick(page, 'SRV') // The radar gave no storm movement then.
  await expect(page.getByTestId('message-0')).toBeVisible()
  await page.waitForTimeout(6000) // Longer than the timer that looks at everything again.
  expect(await over()).toBe(before)
  await page.getByTestId('storms-open').click()
  await expect(page.getByText('Storms are off the map')).toBeVisible()
  await app.close()
})

test('a radar that has been down gets the sky of its last scan, and says the date', async () => {
  const days = 3 * 24 * 60
  const { app, page } = await open({ scans: { KTLX: { ...half, minutesOld: days } }, view: { satellite: 'IR' } })
  await expect(page.getByTestId('scan-age')).toHaveText('STALE: 3 days old')
  await expect.poll(async () => Math.round((Date.now() - Number((await asked(app)).filter((a) => a.startsWith('sky IR ')).at(-1)!.split(' ')[2])) / 60_000) - days).toBeLessThanOrEqual(1)
  const date = await page.evaluate((ms) => new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' }), Date.now() - days * 60_000)
  await expect.poll(async () => (await page.getByTestId('heading-0').innerText()).split(date).length - 1).toBe(2) // Of the radar and of the satellite.
  await app.close()
})

test('no lightning data is not the same as no lightning', async () => {
  const past = [{ minutesOld: 60, code: 120 }, { minutesOld: 1, code: 210 }]
  const { app, page } = await open({ past, sky: { flashes: [], newestMinutesOld: null }, view: { lightning: true } })
  await expect(page.getByTestId('sky-notice')).toHaveText('No lightning data is coming from the satellite.')
  await page.keyboard.press(',')
  await expect(page.getByTestId('sky-notice')).toHaveText('There is no lightning data for this time.')
  await page.getByTestId('layers-open').click()
  await expect(page.locator('#layers')).toContainText('15 minutes')
  await app.close()
})

test('a playing loop does not ask for the newest satellite picture on every round', async () => {
  const past = [{ minutesOld: 11, code: 100 }, { minutesOld: 6, code: 120 }, { minutesOld: 1, code: 210 }]
  const { app, page } = await open({ past, view: { satellite: 'IR', lightning: true } })
  await page.keyboard.press(' ')
  await page.waitForTimeout(8000)
  const all = await asked(app)
  expect(all.filter((a) => a === 'sky IR null').length).toBeLessThanOrEqual(2)
  expect(all.filter((a) => a === 'flashes null').length).toBeLessThanOrEqual(2)
  expect(new Set(all.filter((a) => a.startsWith('sky IR '))).size).toBeGreaterThan(2)
  await app.close()
})

test('a national map of now keeps the sky of now, also when the radar has been down', async () => {
  const { app, page } = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { ...half, minutesOld: 3 * 24 * 60 } }, sky: { image, flashes: [] }, view: { products: ['MESH'], satellite: 'IR' }, answers: { MESH: { code: 30, minutesOld: 2 } } }, { waitFor: 'made-KTLX|MESH|0' })
  await page.waitForTimeout(1500) // Until everything that was asked for has come.
  await expect(page.getByTestId('heading-0')).toContainText('over infrared')
  const date = await page.evaluate((ms) => new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' }), Date.now() - 3 * 24 * 60 * 60_000)
  await expect(page.getByTestId('heading-0')).not.toContainText(date)
  await app.close()
})

test('a map whose past picture cannot be loaded does not keep the newest one beside the past', async () => {
  const past = [{ minutesOld: 60, code: 120 }, { minutesOld: 1, code: 210 }]
  const { app, page } = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: half }, past, sky: { image, flashes: [] }, view: { panes: 2, products: ['MESH', 'REF'], satellite: 'IR' } }, { waitFor: 'made-KTLX|MESH|0' })
  await drawn(page, 1, 'made-KTLX|REF|0')
  await changeAnswer(app, 'MESH', { fails: true })
  await page.keyboard.press(',')
  await drawn(page, 1, 'past-60|REF|loop')
  await expect(page.getByTestId('message-0')).toHaveText('Could not load this picture. Trying again.', { timeout: 2000 })
  await expect.poll(async () => (await asked(app)).filter((a) => a.startsWith('sky IR ')).at(-1)).not.toBe('sky IR null')
  await expect(page.getByTestId('heading-1')).not.toContainText('STALE')
  await app.close()
})
