import { expect, test } from '@playwright/test'
import { colorAt, FOLDED_RGB, PALETTES } from '../src/core/colors'
import { rangeAzimuth, slantRangeKm } from '../src/core/geometry'
import { changeFeed, KTLX, KVNX, openFake, PAEC, countOf, pick, pixelsOf, scanInfo, sendStatus, type FakeScan, tiltTo } from './fake'
import { pixelOf } from './launch'

const HOT = colorAt(PALETTES.REF, 72)
const hot: FakeScan = { code: 210 } // 72 dBZ everywhere
const MILD = colorAt(PALETTES.REF, 25)
const mild: FakeScan = { code: 116 } // 25 dBZ everywhere
const at = (site: { id: string }, scan: FakeScan) => ({ sites: [KTLX, KVNX, PAEC], last: site.id, scans: { [site.id]: scan } })

// Roads and labels can cover part of a gate but cannot add to it, so check that
// every lit pixel is inside the true outline, and that enough of them are there.
for (const { site, zoom, gates, row, elevationDeg } of [
  { site: KTLX, zoom: 7, gates: [390, 391, 392, 393], row: 45, elevationDeg: 0.5 },
  { site: KTLX, zoom: 9, gates: [200, 201], row: 75, elevationDeg: 0.5 },
  { site: KTLX, zoom: 12, gates: [4], row: 120, elevationDeg: 0.5 },
  { site: KTLX, zoom: 9, gates: [200, 201], row: 75, elevationDeg: 19.5 },
  { site: PAEC, zoom: 8, gates: [180, 181], row: 200, elevationDeg: 0.5 },
  { site: PAEC, zoom: 9, gates: [80, 81], row: 330, elevationDeg: 19.5 },
]) {
  test(`${site.id} gate at ${elevationDeg} degrees stays inside its true outline at zoom ${zoom}`, async () => {
    const { app, page } = await openFake(at(site, { code: 210, elevationDeg, lit: { rows: [row], gates } }), { waitFor: `made-${site.id}|REF|0` })
    await page.locator('#view canvas').focus()
    for (let z = 7; z < zoom; z++) { await page.keyboard.press('='); await page.waitForTimeout(450) }
    await page.waitForTimeout(700)
    const { pixels, box } = await pixelsOf(app, page, HOT)
    await app.close()

    const near = 2.125 + 0.25 * (gates[0]! - 0.5)
    const far = 2.125 + 0.25 * (gates.at(-1)! + 0.5)
    const world = 512 * 2 ** zoom
    const y0 = Math.asinh(Math.tan((site.lat * Math.PI) / 180))
    const off = pixels.map(([px, py]) => {
      const lon = site.lon + ((px - box.width / 2) / world) * 360
      const lat = (Math.atan(Math.sinh(y0 - ((py - box.height / 2) / world) * 2 * Math.PI)) * 180) / Math.PI
      const kmPerPixel = (2 * Math.PI * 6371 * Math.cos((lat * Math.PI) / 180)) / world
      const point = rangeAzimuth(site, { lat, lon })
      const slant = slantRangeKm(point.rangeKm, elevationDeg, site.elevM / 1000)
      const across = (Math.abs(point.azimuthDeg - (row + 0.5)) - 0.5) * (Math.PI / 180) * point.rangeKm
      return Math.max(near - slant, slant - far, across) / kmPerPixel
    })
    const scale = (2 * Math.PI * 6371 * Math.cos((site.lat * Math.PI) / 180)) / world
    const squash = Math.cos((elevationDeg * Math.PI) / 180) ** 2
    const area = ((far - near) * ((near + far) / 2) * (Math.PI / 180) * squash) / scale ** 2
    console.log(`${site.id} ${elevationDeg} deg zoom ${zoom}: ${pixels.length} lit pixels of about ${area.toFixed(1)}; furthest outside ${Math.max(...off).toFixed(2)} px`)
    expect(pixels.length).toBeGreaterThan(area * 0.5)
    expect(Math.max(...off)).toBeLessThan(0.75) // A pixel is lit by its center.
  })
}

test('readout, stale warning, beam height, and quick product switching', async () => {
  const { app, page, errors } = await openFake(at(KTLX, { code: 210, rows: 720, gates: 1832, minutesOld: 25, antennaM: 5000 }), { waitFor: 'made-KTLX|REF|0' })
  await expect(page.getByTestId('scan-age')).toHaveText('STALE: 25 min old')
  const box = (await page.locator('#map').boundingBox())!
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2)
  await expect(page.getByTestId('readout')).toContainText('72.0 dBZ')
  // 5,000 m is 16,404 ft, so this also shows that the scan's own antenna height is used.
  await expect(page.getByTestId('readout')).toContainText(/beam 1[78],\d00 ft MSL/)
  await pick(page, 'CLEAN')
  await page.locator('body[data-drawn="made-KTLX|CLEAN|0"]').waitFor()
  // Values along the bar, in the unit of the reading, with the words for its two ends.
  await expect(page.getByTestId('legend-low')).toHaveText('toward')
  await expect(page.getByTestId('legend-high')).toHaveText('away')
  await expect(page.getByTestId('legend-labels').locator('span')).toHaveText(['≤-135', '-90', '-45', '0', '45', '90', '135+'])
  await expect(page.getByTestId('legend-unit')).toHaveText('mph')
  await expect(page.getByTestId('legend-folded')).toBeHidden()
  await page.keyboard.press(']')
  await page.locator('body[data-drawn="made-KTLX|CLEAN|1"]').waitFor()
  const ms = Number(await page.locator('body').getAttribute('data-draw-ms'))
  console.log(`switch drew in ${ms} ms`)
  expect(ms).toBeLessThan(100)
  expect(errors).toEqual([])
  await app.close()
})

test('range folded gates and 16-bit products get their own colors', async () => {
  const { app, page } = await openFake(at(KTLX, { code: 1 }), { waitFor: 'made-KTLX|REF|0' })
  expect(await countOf(app, page, FOLDED_RGB)).toBeGreaterThan(50_000)
  await expect(page.getByTestId('legend-folded')).toBeVisible()
  const box = (await page.locator('#map').boundingBox())!
  await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2)
  await expect(page.getByTestId('readout')).toContainText('Range folded')
  // 700 needs the second byte: its low byte alone would read as 66 degrees.
  await changeFeed(app, 'KTLX', { code: 700, scale: 2.8361, offset: 2 })
  await pick(page, 'PHI')
  await page.locator('body[data-drawn="made-KTLX|PHI|0"]').waitFor()
  expect(await countOf(app, page, colorAt(PALETTES.PHI, 698 / 2.8361))).toBeGreaterThan(50_000)
  await page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2) // Back from the button.
  await expect(page.getByTestId('readout')).toContainText('246°')
  await app.close()
})

test('the readout follows the map when it moves under a still cursor', async () => {
  const { app, page } = await openFake(at(KTLX, hot), { waitFor: 'made-KTLX|REF|0' })
  const box = (await page.locator('#map').boundingBox())!
  const spot = { x: box.x + box.width / 2 + 100, y: box.y + box.height / 2 }
  const miles = async () => {
    await expect(page.getByTestId('readout')).toContainText(' mi at ')
    return Number(/([\d.]+) mi/.exec(await page.getByTestId('readout').innerText())![1])
  }
  await page.locator('#view canvas').focus()
  await page.mouse.move(spot.x, spot.y)
  const first = await miles()
  await page.keyboard.press('ArrowRight')
  await page.waitForTimeout(900)
  const moved = await miles()
  await page.mouse.move(spot.x + 1, spot.y)
  const nudged = await miles()
  expect(moved).toBeGreaterThan(first + 20)
  expect(Math.abs(nudged - moved)).toBeLessThan(1.5)
  await app.close()
})

test('radar still draws when the map is panned past the date line', async () => {
  const { app, page } = await openFake(at(PAEC, hot), { waitFor: 'made-PAEC|REF|0' })
  await page.locator('#view canvas').focus()
  for (let i = 0; i < 3; i++) { await page.keyboard.press('-'); await page.waitForTimeout(450) }
  const before = await countOf(app, page, HOT)
  for (let i = 0; i < 4; i++) { await page.keyboard.press('ArrowLeft'); await page.waitForTimeout(450) }
  const after = await countOf(app, page, HOT)
  await app.close()
  expect(before).toBeGreaterThan(5000)
  expect(after).toBeGreaterThan(before * 0.9)
})

test('radar comes back after the graphics context is lost', async () => {
  const { app, page } = await openFake(at(KTLX, hot), { waitFor: 'made-KTLX|REF|0' })
  await page.evaluate(() => {
    const gl = document.querySelector<HTMLCanvasElement>('#view canvas')!.getContext('webgl2')!
    ;(globalThis as any).loss = gl.getExtension('WEBGL_lose_context')
    ;(globalThis as any).loss.loseContext()
  })
  await expect(page.getByTestId('map-notice')).toContainText(/graphics/i)
  await page.evaluate(() => (globalThis as any).loss.restoreContext())
  await expect(page.getByTestId('map-notice')).toBeHidden()
  await expect.poll(() => countOf(app, page, HOT)).toBeGreaterThan(50_000)
  // It must also keep working, not just show the old picture.
  await changeFeed(app, 'KTLX', mild)
  await tiltTo(page, 1)
  await page.locator('body[data-drawn="made-KTLX|REF|1"]').waitFor()
  expect(await countOf(app, page, MILD)).toBeGreaterThan(50_000)
  await app.close()
})

/** Clicks KVNX on a map centered on KTLX at zoom 7. */
async function pickVance(page: import('@playwright/test').Page) {
  const box = (await page.locator('#map').boundingBox())!
  const p = pixelOf(KVNX.lon, KVNX.lat, { center: [KTLX.lon, KTLX.lat], zoom: 7 }, box.width, box.height)
  await page.mouse.click(box.x + p.x, box.y + p.y)
  await expect(page.getByTestId('site-id')).toHaveText('KVNX')
}

test('choosing another site clears the old radar and ignores its late updates', async () => {
  const { app, page } = await openFake({ sites: [KTLX, KVNX], last: 'KTLX', scans: { KTLX: hot, KVNX: { ...mild, silent: true } } }, { waitFor: 'made-KTLX|REF|0' })
  await pickVance(page)
  expect(await countOf(app, page, HOT)).toBe(0)
  await sendStatus(app, { site: 'KTLX', scan: { ...scanInfo('KTLX'), id: 'made-KTLX' } })
  await page.waitForTimeout(500)
  expect(await countOf(app, page, HOT)).toBe(0)
  await sendStatus(app, { site: 'KVNX', scan: scanInfo('KVNX') })
  await page.locator('body[data-drawn="made-KVNX|REF|0"]').waitFor()
  expect(await countOf(app, page, MILD)).toBeGreaterThan(50_000)
  await app.close()
})

test('a slow answer for the old site is not drawn over the new one', async () => {
  const { app, page } = await openFake({ sites: [KTLX, KVNX], last: 'KTLX', scans: { KTLX: { ...hot, delayMs: 2500 }, KVNX: mild } })
  await pickVance(page)
  await page.locator('body[data-drawn="made-KVNX|REF|0"]').waitFor()
  await page.waitForTimeout(2800)
  expect(await countOf(app, page, HOT)).toBe(0)
  expect(await countOf(app, page, MILD)).toBeGreaterThan(50_000)
  await app.close()
})

test('a scan that was briefly unavailable is drawn when it is reported again', async () => {
  const { app, page } = await openFake(at(KTLX, { ...hot, gone: true }))
  await expect.poll(() => app.evaluate(() => (globalThis as any).asked.length)).toBe(1)
  await changeFeed(app, 'KTLX', { gone: false })
  await sendStatus(app, { site: 'KTLX', loading: true })
  await sendStatus(app, { site: 'KTLX', scan: scanInfo('KTLX') })
  await page.locator('body[data-drawn="made-KTLX|REF|0"]').waitFor({ timeout: 5000 })
  await app.close()
})

test('choosing the same site again keeps its radar on screen', async () => {
  const { app, page } = await openFake(at(KTLX, hot), { waitFor: 'made-KTLX|REF|0' })
  await changeFeed(app, 'KTLX', { silent: true })
  const box = (await page.locator('#map').boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await page.waitForTimeout(400)
  expect(await countOf(app, page, HOT)).toBeGreaterThan(50_000)
  await expect(page.getByTestId('scan-age')).toHaveText('1 min old')
  await app.close()
})

test('ages use the feed time when the PC clock is wrong', async () => {
  const day = 24 * 60
  const { app, page } = await openFake(at(KTLX, { ...hot, minutesOld: 13.5 - day }), { waitFor: 'made-KTLX|REF|0' })
  await expect(page.getByTestId('scan-age')).toHaveText("age unknown, check this computer's clock")
  await expect(page.getByTestId('scan-age')).toHaveAttribute('data-level', 'unknown')
  await sendStatus(app, { site: 'KTLX', scan: { ...scanInfo('KTLX'), id: 'made-KTLX' }, nowMs: Date.now() + day * 60_000 })
  await expect(page.getByTestId('scan-age')).toHaveText('13 min old')
  await app.close()
})
