import { expect, test, type Page } from '@playwright/test'
import { colorOf, type Alert } from '../src/core/alerts'
import type { Rotation, Storm } from '../src/shared/api'
import { countOf, KTLX, KVNX, openFake, sendStatus, sendStorms, type FakeFeed, pixelsOf } from './fake'
import { clearCache, host } from './hosts'
import { pixelOf } from './launch'

const storm = (id: string, lon: number, lat: number, maxDbz: number, more: Partial<Storm> = {}): Storm => ({
  id, lon, lat, movement: { fromDeg: 225, knots: 40 }, forecast: [1, 2, 3, 4].map((i) => ({ minutes: 15 * i, lon: lon + 0.2 * i, lat: lat + 0.15 * i })),
  details: { tvs: false, hail: { chance: 0, severeChance: 0, maxInches: 0, under: false }, vil: 5, maxDbz, topKft: 30 }, ...more,
})
const spin = (id: string, lon: number, lat: number, rank: number, tvs = false): Rotation => ({ lat, lon, rank, number: 1, lowLevel: false, storm: id, lowKnots: 30, maxKnots: 40, baseKft: 5, tvs })
const open = (more: Partial<FakeFeed> = {}) =>
  openFake({ sites: [KTLX, KVNX], last: 'KTLX', scans: { KTLX: { code: 130 }, KVNX: { code: 0 } }, ...more }, { waitFor: 'made-KTLX|REF|0' })
const at = async (page: Page, lon: number, lat: number) => {
  const b = (await page.locator('#map').boundingBox())!
  const p = pixelOf(lon, lat, { center: [KTLX.lon, KTLX.lat], zoom: 7 }, b.width, b.height)
  return [b.x + p.x, b.y + p.y] as const
}
const WHITE = [255, 255, 255]
const ROTATION = [255, 79, 216]
const TVS = [255, 47, 47]

test('storms are drawn over the radar, and a click opens the details', async () => {
  const { app, page, errors } = await open()
  const before = await countOf(app, page, WHITE)
  await sendStorms(app, { site: 'KTLX', storms: [storm('A1', -98.2, 34.6, 52)], rotations: [spin('A1', -98.2, 34.6, 7)] })
  await expect.poll(() => countOf(app, page, WHITE)).toBeGreaterThan(before + 40)
  expect(await countOf(app, page, ROTATION)).toBeGreaterThan(100)
  await expect(page.getByTestId('storms-open')).toHaveText('Storms 1')
  await page.mouse.click(...(await at(page, -98.2, 34.6)))
  await expect(page.getByTestId('storm')).toContainText('Moving northeast at 46 mph')
  await expect(page.getByTestId('storm')).toContainText('Strongest echo: 52 dBZ')
  await expect(page.getByTestId('storm')).toContainText('strength 7 of 25')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('storms')).toBeHidden()
  expect(errors).toEqual([])
  await app.close()
})

test('storms and radar sites do not wait for the names, when the font never arrives', async () => {
  const { app, page } = await open()
  await host(app, 'hangs', '/fonts/')
  await clearCache(app)
  await page.reload()
  await page.locator('body[data-drawn="made-KTLX|REF|0"]').waitFor()
  await sendStorms(app, { site: 'KTLX', storms: [storm('A1', -98.2, 34.6, 52)], rotations: [spin('A1', -98.2, 34.6, 12, true)] })
  await expect.poll(() => countOf(app, page, TVS)).toBeGreaterThan(100)
  const box = (await page.locator('#map').boundingBox())!
  const ring = (await pixelsOf(app, page, [255, 255, 255])).pixels.filter(([x, y]) => Math.hypot(x - box.width / 2, y - box.height / 2) < 12)
  expect(ring.length).toBeGreaterThan(15) // Of the chosen radar.
  await app.close()
})

test('in the smallest window a panel covers neither the storm picked from it nor a notice', async () => {
  const { app, page } = await open()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(900, 600))
  await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThan(910)
  await sendStorms(app, { site: 'KTLX', storms: [storm('A1', -98.2, 34.6, 52)], rotations: [spin('A1', -98.2, 34.6, 12, true)] })
  await page.getByTestId('storms-open').click()
  await page.getByTestId('storm-item').click()
  await page.waitForTimeout(1200)
  expect(await countOf(app, page, TVS)).toBeGreaterThan(100)
  await sendStatus(app, { site: 'KTLX', problem: 'Radar feed cannot be reached. Trying again shortly.' })
  const [notice, panel] = [(await page.getByTestId('notice').boundingBox())!, (await page.getByTestId('storms').boundingBox())!]
  expect(notice.x + notice.width).toBeLessThanOrEqual(panel.x)
  await app.close()
})

test('weak storms and weak rotation wait to be asked for', async () => {
  const { app, page } = await open()
  await sendStorms(app, { site: 'KTLX', storms: [storm('A1', -98.2, 34.6, 40), storm('B2', -97, 34.5, 50)], rotations: [spin('A1', -98.2, 34.6, 3)] })
  await expect(page.getByTestId('storms-open')).toHaveText('Storms 1')
  expect(await countOf(app, page, ROTATION)).toBeLessThan(20)
  await page.getByTestId('storms-open').click()
  await expect(page.getByTestId('storm-item')).toHaveCount(1)
  await page.getByTestId('part-weak').check()
  await page.getByTestId('part-weakRotation').check()
  await expect(page.getByTestId('storm-item')).toHaveCount(2)
  await expect.poll(() => countOf(app, page, ROTATION)).toBeGreaterThan(100)
  await app.close()
})

test('a tornado signature is red, comes first and carries a caution', async () => {
  const { app, page } = await open()
  await sendStorms(app, { site: 'KTLX', storms: [storm('A1', -97, 34.5, 60), storm('B2', -98.2, 34.6, 42)], rotations: [spin('B2', -98.2, 34.6, 12, true)] })
  await expect.poll(() => countOf(app, page, TVS)).toBeGreaterThan(100)
  await page.getByTestId('storms-open').click()
  await expect(page.getByTestId('storm-item').first()).toContainText('Tornado signature')
  await page.getByTestId('storm-item').first().click()
  await expect(page.getByTestId('storm-tvs')).toContainText('not proof of a tornado')
  await app.close()
})

test('a storm inside a warning is picked first, and only one panel is open', async () => {
  const s = 1.2
  const [x, y] = [-98.8, 34]
  const alert: Alert = {
    id: 'w', event: 'w', replaces: [], kind: 'tornado', title: 'Tornado Warning', area: 'Some County', facts: [], text: 'Text', instruction: '', sender: 'NWS', sentMs: Date.now(), endsMs: Date.now() + 3e6,
    rings: [[[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]],
  }
  const { app, page } = await open({ alerts: [alert] })
  await sendStorms(app, { site: 'KTLX', storms: [storm('A1', -98.2, 34.6, 52)] })
  await expect.poll(() => countOf(app, page, WHITE)).toBeGreaterThan(40)
  expect(await countOf(app, page, colorOf('tornado').match(/\w\w/g)!.map((h) => parseInt(h, 16)))).toBeGreaterThan(200)
  await page.mouse.click(...(await at(page, -98.6, 34.2)))
  await expect(page.getByTestId('alerts')).toContainText('Tornado Warning')
  await page.mouse.click(...(await at(page, -98.2, 34.6)))
  await expect(page.getByTestId('storm')).toContainText('Storm A1')
  await expect(page.getByTestId('alerts')).toBeHidden()
  await app.close()
})

test('storms go when the site changes, on past scans, and when they are old', async () => {
  const { app, page } = await open({ past: [{ minutesOld: 20, code: 130 }, { minutesOld: 10, code: 130 }, { minutesOld: 1, code: 130 }] })
  const spinning = { storms: [storm('A1', -98.2, 34.6, 52)], rotations: [spin('A1', -98.2, 34.6, 7)] }
  await sendStorms(app, { site: 'KTLX', ...spinning })
  await expect.poll(() => countOf(app, page, ROTATION)).toBeGreaterThan(100)
  await sendStorms(app, { site: 'KVNX', storms: [], rotations: [] }) // Not the site on screen.
  await page.waitForTimeout(200)
  expect(await countOf(app, page, ROTATION)).toBeGreaterThan(100)
  await expect(page.getByTestId('loop-play')).toBeEnabled()
  await page.keyboard.press(',')
  await expect(page.getByTestId('scan-age')).toContainText('PAST')
  await expect.poll(() => countOf(app, page, ROTATION)).toBeLessThan(20)
  await page.getByTestId('loop-live').click()
  await expect.poll(() => countOf(app, page, ROTATION)).toBeGreaterThan(100)
  await sendStorms(app, { site: 'KTLX', ...spinning, timeMs: Date.now() - 28 * 60_000 })
  await expect.poll(() => countOf(app, page, ROTATION)).toBeLessThan(20)
  await sendStorms(app, { site: 'KTLX', ...spinning })
  await expect.poll(() => countOf(app, page, ROTATION)).toBeGreaterThan(100)
  await page.mouse.click(...(await at(page, KVNX.lon, KVNX.lat)))
  await expect(page.getByTestId('site-id')).toHaveText('KVNX')
  await expect.poll(() => countOf(app, page, ROTATION)).toBeLessThan(20)
  await app.close()
})

test('lasting trouble with storms is said on the map, and out of date is not the same as none', async () => {
  test.setTimeout(90_000)
  const { app, page } = await open()
  const problem = 'Storm tracks could not be updated. Trying again.'
  const old = { site: 'KTLX', storms: [storm('A1', -98.2, 34.6, 52)], timeMs: Date.now() - 20 * 60_000, problem }
  await sendStorms(app, old)
  await page.waitForTimeout(6000)
  await expect(page.getByTestId('storm-notice')).toBeHidden() // It may be over in a moment.
  await expect(page.getByTestId('storm-notice')).toHaveText(`${problem} Storms shown are 21 min old.`, { timeout: 50_000 })
  await sendStorms(app, { ...old, problem: null })
  await expect(page.getByTestId('storm-notice')).toBeHidden()
  await page.getByTestId('storms-open').click()
  await sendStorms(app, { ...old, problem: null, timeMs: Date.now() - 28 * 60_000 })
  await expect(page.getByTestId('storm-note')).toHaveText('Storm tracks are out of date. Waiting for new ones.')
  await sendStorms(app, { site: 'KTLX', timeMs: null, loading: true })
  await expect(page.getByTestId('storm-note')).toHaveText('Loading storms.')
  await app.close()
})

test('a tornado signature outside any tracked storm can be opened', async () => {
  const { app, page } = await open()
  const alone: Storm = { id: 'Rotation 1', alone: true, lon: -98.2, lat: 34.6, movement: null, forecast: [], details: null }
  await sendStorms(app, { site: 'KTLX', storms: [alone], rotations: [spin('Rotation 1', -98.2, 34.6, 4, true)] })
  await expect(page.getByTestId('storms-open')).toHaveText('Storms 1')
  await page.mouse.click(...(await at(page, -98.2, 34.6)))
  await expect(page.getByTestId('storm').locator('h3')).toHaveText('Rotation 1')
  await expect(page.getByTestId('storm-tvs')).toBeVisible()
  await app.close()
})

test('an open storm that is gone is only called gone when that is known', async () => {
  const { app, page } = await open()
  const [one, two] = [storm('A1', -98.2, 34.6, 52), storm('B2', -97, 34.4, 50)]
  const gone = page.getByTestId('storm-gone')
  await sendStorms(app, { site: 'KTLX', storms: [one, two] })
  await page.getByTestId('storms-open').click()
  await page.getByTestId('storm-item').first().click()
  await sendStorms(app, { site: 'KTLX', storms: [two] })
  await expect(gone).toHaveText('Storm A1 is not in the newest scan.')
  await sendStorms(app, { site: 'KTLX', storms: [one, two] })
  await expect(gone).toHaveCount(0)
  await page.getByTestId('storm-item').first().click()
  await sendStorms(app, { site: 'KTLX', storms: [two], problem: 'Rotation missing for the newest scan. Trying again.' })
  await expect(page.getByTestId('storm-item')).toHaveCount(1)
  await expect(gone).toHaveCount(0)
  await app.close()
})

test('it says when there are none, and when they could not be loaded', async () => {
  const { app, page } = await open()
  await page.getByTestId('storms-open').click()
  await sendStorms(app, { site: 'KTLX', timeMs: null })
  await expect(page.getByTestId('storm-note')).toHaveText('No storms are being tracked.')
  await sendStorms(app, { site: 'KTLX', timeMs: null, problem: 'Storm tracks could not be updated. Trying again.' })
  await expect(page.getByTestId('storm-note')).toHaveText('Storm tracks could not be updated. Trying again.')
  await app.close()
})
