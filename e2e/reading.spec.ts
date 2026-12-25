import { expect, test, type Page } from '@playwright/test'
import type { Alert } from '../src/core/alerts'
import { colorAt, PALETTES } from '../src/core/colors'
import { scanAngles } from '../src/core/fixed-grid'
import { rangeAzimuth, slantRangeKm } from '../src/core/geometry'
import { infoOf } from '../src/core/products/catalog'
import { changeFeed, countOf, KTLX, KVNX, openFake, PAEC, pick, pixelsOf, saved, scanInfo, sendStatus, sendStorms, setSimple, setUnit, type FakeScan, tiltTo } from './fake'
import { pixelOf } from './launch'

// Exact by definition: NIST Special Publication 811 (2008), appendix B.8. 1 mile = 1609.344 m, 1 nautical mile = 1852 m.
const KM_PER_MILE = 1.609344
const KM_PER_NAUTICAL_MILE = 1.852

const HOT = colorAt(PALETTES.REF, 72)
const hot: FakeScan = { code: 210 }
const MILD = colorAt(PALETTES.REF, 25)
const at = (site: { id: string }, scan: FakeScan) => ({ sites: [KTLX, KVNX, PAEC], last: site.id, scans: { [site.id]: scan } })
const ready = { waitFor: 'made-KTLX|REF|0' }
const readout = async (page: Page) => {
  await expect(page.getByTestId('readout')).toContainText(' mi at ')
  return page.getByTestId('readout').innerText()
}
const place = (text: string) => {
  const [, miles, deg] = /([\d.]+) mi at (\d+)°/.exec(text)!
  return { miles: Number(miles), deg: Number(deg) }
}

test('distance, bearing and scan time are right', async () => {
  const { app, page } = await openFake(at(KTLX, { ...hot, minutesOld: 25 }), ready)
  const box = (await page.locator('#map').boundingBox())!
  const [dx, dy] = [140, -90]
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy)
  const world = 512 * 2 ** 7
  const lon = KTLX.lon + (dx / world) * 360
  const lat = (Math.atan(Math.sinh(Math.asinh(Math.tan((KTLX.lat * Math.PI) / 180)) - (dy / world) * 2 * Math.PI)) * 180) / Math.PI
  const true_ = rangeAzimuth(KTLX, { lat, lon })
  const said = place(await readout(page))
  expect(Math.abs(said.miles - true_.rangeKm / KM_PER_MILE)).toBeLessThan(0.6)
  expect(Math.abs(said.deg - true_.azimuthDeg)).toBeLessThan(1.5)
  // The clock on the bar is local time and says which zone that is. It is the scan's time, not the time now.
  const shown = await page.getByTestId('scan-time').innerText()
  const zone = await page.evaluate(() => new Intl.DateTimeFormat([], { timeZoneName: 'short' }).formatToParts(Date.now() - 25 * 60_000).find((p) => p.type === 'timeZoneName')!.value)
  expect(zone).not.toBe('')
  expect(shown.endsWith(` ${zone}`)).toBe(true)
  // The date and the time with its seconds are written as this computer writes them: "Dec 25, 9:03:15 AM" in US
  // English, "25. Dez., 09:03:15" in German. The scan is from the minute 25 minutes ago or the one before it, so the
  // clock shows one of the 120 seconds of those two.
  const expected = await page.evaluate(() => {
    const from = Math.floor((Date.now() - 26 * 60_000) / 60_000) * 60_000
    return Array.from({ length: 120 }, (_, second) => new Date(from + second * 1000)).map((then) =>
      `${then.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${then.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}`)
  })
  expect(expected).toContain(shown.slice(0, -zone.length - 1))
  // The heading of the map gives the same time, with the same zone.
  await expect(page.getByTestId('heading-0')).toContainText(` ${zone} · `)
  await app.close()
})

test('the UTC switch writes every time in UTC, in the full view only, and is kept', async () => {
  const past = [{ minutesOld: 45, code: 120 }, { minutesOld: 25, code: 210 }]
  // A satellite picture under the radar and one warning near it, so that their times are on screen too.
  const sight = { lonDeg: -75, heightM: 35786023, equatorM: 6378137, poleM: 6356752.31414, sweep: 'x' as const }
  const [middle, step] = [scanAngles(sight, KTLX)!, 0.000056]
  const image = { band: 'IR' as const, satellite: 'GOES-19', view: sight, dx: step, dy: -step, cols: 1000, rows: 1000, x0: middle.x - 500 * step, y0: middle.y + 500 * step, scale: 10, offset: 1000, code: 500 }
  const endsMs = Date.now() + 50 * 60_000
  const warning: Alert = {
    id: 'made-1', event: 'made', replaces: [], kind: 'severe', title: 'Severe Thunderstorm Warning', area: 'Some County, OK', facts: [], text: 'Text.', instruction: '',
    sender: 'NWS Norman OK', sentMs: Date.now() - 60_000, endsMs, rings: [[[-97, 35.5], [-96.4, 35.5], [-96.4, 36.1], [-97, 36.1], [-97, 35.5]]],
  }
  const { app, page } = await openFake({ ...at(KTLX, { ...hot, minutesOld: 25 }), past, sky: { image, flashes: [] }, alerts: [warning], view: { utc: true, satellite: 'IR' } }, ready)
  const zone = await page.evaluate(() => new Intl.DateTimeFormat([], { timeZoneName: 'short' }).formatToParts(Date.now() - 25 * 60_000).find((p) => p.type === 'timeZoneName')!.value)
  /** Text as a pattern that matches only itself. The name of a zone can be "GMT+5:30", and a date "24. Dez.". */
  const exactly = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const inZone = new RegExp(` ${exactly(zone)}$`)
  // A date in UTC as this computer writes one, which may be "Dec 25", "25 Dec" or "25. Dez.". Every scan
  // and picture here is less than an hour old, so its date is that of this hour or of the one before or after.
  const dates = await page.evaluate(() => [-1, 0, 1].map((hours) => new Date(Date.now() + hours * 3_600_000).toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' })))
  const date = `(?:${[...new Set(dates)].map(exactly).join('|')}), `
  const [time, heading, track, utc] = [page.getByTestId('scan-time'), page.getByTestId('heading-0'), page.getByTestId('loop-track'), page.getByTestId('mode-utc')]
  /** The scan's hour and minute in UTC. It was made a few seconds before or after the minute changed. */
  const expected = () => [25, 26].map((old) => new Date(Date.now() - old * 60_000).toISOString().slice(11, 16))
  /** What the heading says of the satellite picture: the time it was taken. */
  const over = async () => (await heading.innerText()).split(' · ').find((part) => part.startsWith('over infrared ')) ?? ''
  /** The line of the warning in the list of warnings, which says until when it lasts. Opens the list and closes it again. */
  const until = async () => {
    await page.getByTestId('alerts-open').click()
    const line = await page.getByTestId('alert-item').locator('small').innerText()
    await page.getByTestId('alerts-close').click()
    return line
  }
  const inUtc = async () => {
    // The saved choice is used from the start. The strip always has the date, and seconds.
    await expect(time).toHaveText(new RegExp(`^${date}\\d\\d:\\d\\d:\\d\\d UTC$`))
    expect(expected()).toContain(/(\d\d:\d\d):\d\d UTC$/.exec(await time.innerText())![1])
    await expect(heading).toContainText(/\d\d:\d\d UTC · /)
    await expect.poll(over).toMatch(new RegExp(`^over infrared (${date})?\\d\\d:\\d\\d UTC$`))
    await expect(heading).not.toContainText(zone === 'UTC' ? 'no other zone' : ` ${zone}`)
  }
  await inUtc()
  // The warning ends at a time that is known here to the minute. Its day is in the line when that is not today's.
  const endsDay = await page.evaluate((ms) => new Date(ms).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }), endsMs)
  const endsUtc = new RegExp(`^Until (${exactly(endsDay)}, )?${new Date(endsMs).toISOString().slice(11, 16)} UTC$`)
  expect(await until()).toMatch(endsUtc)
  await sendStorms(app, { site: 'KTLX', storms: [] })
  await page.getByTestId('storms-open').click()
  await expect(page.getByTestId('storm-note').first()).toHaveText(new RegExp(`^From the (${date})?\\d\\d:\\d\\d UTC scan of KTLX\\.`))
  await page.keyboard.press(',')
  await expect(page.getByTestId('scan-age')).toContainText('PAST')
  await expect(track).toHaveAttribute('aria-valuetext', new RegExp(`^(${date})?\\d\\d:\\d\\d UTC$`))
  await page.getByTestId('loop-live').click()

  // Switched off, every one of them is in the zone of this computer again, and says so.
  await page.getByTestId('product-open').click()
  await expect(utc).toHaveAttribute('aria-pressed', 'true')
  await utc.click()
  await expect(utc).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('Escape')
  expect((await saved(app)).at(-1)).toMatchObject({ utc: false })
  if (zone !== 'UTC') {
    await expect(time).not.toContainText('UTC')
    await expect(page.getByTestId('storm-note').first()).not.toContainText('UTC')
  }
  expect((await time.innerText()).endsWith(` ${zone}`)).toBe(true)
  await expect(heading).toContainText(` ${zone} · `)
  await expect.poll(over).toMatch(inZone)
  await expect(page.getByTestId('storm-note').first()).toContainText(` ${zone} scan of KTLX.`)

  // Switched on again and saved. The simple view keeps the time of this computer, and does not offer the switch.
  await page.getByTestId('product-open').click()
  await utc.click()
  await page.keyboard.press('Escape')
  expect((await saved(app)).at(-1)).toMatchObject({ utc: true, simple: false })
  await inUtc()
  await setSimple(page, true)
  expect((await time.innerText()).endsWith(` ${zone}`)).toBe(true)
  await expect(heading).toContainText(` ${zone} · `)
  await expect.poll(over).toMatch(inZone)
  await expect(page.getByTestId('storm-note').first()).toContainText(` ${zone} scan of KTLX.`)
  // So do the mark of a past scan in the loop, and the warnings.
  await page.keyboard.press(',')
  await expect(page.getByTestId('scan-age')).toContainText('PAST')
  await expect(track).toHaveAttribute('aria-valuetext', inZone)
  await page.getByTestId('loop-live').click()
  const local = await until()
  expect(local).toMatch(/^Until /)
  expect(local).toMatch(inZone)
  await page.getByTestId('product-open').click()
  await expect(page.getByTestId('mode-simple')).toBeVisible()
  await expect(utc).toBeHidden()
  await page.keyboard.press('Escape')
  // The choice is kept for the full view.
  expect((await saved(app)).at(-1)).toMatchObject({ utc: true, simple: true })
  await setSimple(page, false)
  await inUtc()
  expect(await until()).toMatch(endsUtc)
  await app.close()
})

test('the full view has speeds and distances in the units that were chosen, the simple view in miles', async () => {
  // Velocity from Hookline has 16-bit codes. 20 m/s away from the radar, everywhere: 45 mph, 39 knots.
  const { app, page, errors } = await openFake({ ...at(KTLX, hot), answers: { CLEAN: { code: 24_500, scale: 100, offset: 22_500 } } }, ready)
  const box = (await page.locator('#map').boundingBox())!
  const [readout, labels, unit, scale] = [page.getByTestId('readout'), page.getByTestId('legend-labels').locator('span'), page.getByTestId('legend-unit'), page.locator('.pane .scale')]
  const point = () => page.mouse.move(box.x + box.width / 2 + 150, box.y + box.height / 2)
  /** Chooses a unit in the product menu, and puts the pointer back on the map. */
  const choose = async (button: string) => {
    await page.getByTestId('product-open').click()
    await page.getByTestId(button).click()
    await expect(page.getByTestId(button)).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Escape')
    await point()
  }
  await pick(page, 'CLEAN')
  await page.locator('body[data-drawn="made-KTLX|CLEAN|0"]').waitFor()
  await point()
  await expect(readout).toHaveText(/^45 mph away \(20\.0 m\/s\) {4}[\d.]+ mi at 90° {4}beam [\d,]+ ft MSL$/)
  await expect(unit).toHaveText('mph')
  const miles = Number(/([\d.]+) mi at /.exec(await readout.innerText())![1])

  // Knots: in the reading and on the color bar, whose sentence follows too.
  await page.getByTestId('product-open').click()
  await expect(page.getByTestId('speed-mph')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('distance-mi')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await choose('speed-kt')
  await expect(page.getByTestId('speed-mph')).toHaveAttribute('aria-pressed', 'false')
  expect((await saved(app)).at(-1)).toMatchObject({ units: { speed: 'kt', distance: 'mi' } })
  await expect(readout).toHaveText(/^39 kt away \(20\.0 m\/s\) {4}[\d.]+ mi at 90° {4}beam [\d,]+ ft MSL$/)
  await expect(unit).toHaveText('kt')
  await expect(labels).toHaveText(['≤-120', '-80', '-40', '0', '40', '80', '120+'])
  await expect(scale).toHaveAttribute('title', 'Everything above 117 kt is drawn in the same color, and so is everything below -117 kt.')
  await expect(page.getByTestId('legend-low')).toHaveText('toward')

  // Storm movement as the radar reports it, in the heading of wind inside storms and in the list.
  const details = { tvs: false, hail: { chance: 0, severeChance: 0, maxInches: 0, under: false }, vil: 5, maxDbz: 52, topKft: 30 }
  await sendStorms(app, { site: 'KTLX', storms: [{ id: 'A1', lat: 34.6, lon: -98.2, movement: { fromDeg: 250, knots: 35 }, forecast: [], details }] })
  await pick(page, 'SRV')
  await page.locator('body[data-drawn="made-KTLX|SRV|0"]').waitFor()
  await expect(page.getByTestId('heading-0')).toContainText('storm movement taken out: from 250° at 35 kt')
  await expect(unit).toHaveText('kt')
  await page.getByTestId('storms-open').click()
  const item = page.getByTestId('storm-item').locator('span')
  await expect(item).toHaveText('Moving from 250° at 35 kt')

  // Nautical miles, then kilometers: the same place, in another unit.
  await choose('distance-nmi')
  await expect(readout).toContainText(' nmi at 90°')
  expect(Math.abs(Number(/([\d.]+) nmi at /.exec(await readout.innerText())![1]) - (miles * KM_PER_MILE) / KM_PER_NAUTICAL_MILE)).toBeLessThan(0.15)
  await choose('distance-km')
  await expect(readout).toContainText(' km at 90°')
  expect(Math.abs(Number(/([\d.]+) km at /.exec(await readout.innerText())![1]) - miles * KM_PER_MILE)).toBeLessThan(0.2)
  expect((await saved(app)).at(-1)).toMatchObject({ units: { speed: 'kt', distance: 'km' } })

  // Meters per second are what the radar measures, so nothing stands in brackets behind them.
  await choose('speed-m/s')
  await pick(page, 'CLEAN')
  await page.locator('body[data-drawn="made-KTLX|CLEAN|0"]').waitFor()
  await point()
  await expect(readout).toHaveText(/^20\.0 m\/s away {4}[\d.]+ km at 90° {4}beam [\d,]+ ft MSL$/)
  await expect(unit).toHaveText('m/s')
  await expect(labels).toHaveText(['≤-60', '-40', '-20', '0', '20', '40', '60+'])
  await expect(item).toHaveText('Moving from 250° at 18.0 m/s')

  // The simple view keeps its plain words, miles and miles per hour, and does not offer the choice.
  await setSimple(page, true)
  await page.keyboard.press('3')
  await page.locator('body[data-drawn="made-KTLX|CLEAN|0"]').waitFor()
  await point()
  await expect(readout).toHaveText(/^Moving away from the radar at 45 mph {4}\d+ mi from the radar$/)
  await expect(unit).toHaveText('mph')
  await expect(item).toHaveText('Moving east at 40 mph')
  await page.getByTestId('product-open').click()
  await expect(page.getByTestId('mode-full')).toBeVisible()
  for (const id of ['speed-mph', 'speed-kt', 'speed-m/s', 'distance-mi', 'distance-km', 'distance-nmi']) await expect(page.getByTestId(id)).toBeHidden()
  await page.keyboard.press('Escape')
  // The choice is kept for the full view.
  expect((await saved(app)).at(-1)).toMatchObject({ simple: true, units: { speed: 'm/s', distance: 'km' } })
  await setSimple(page, false)
  await page.keyboard.press('2')
  await page.locator('body[data-drawn="made-KTLX|CLEAN|0"]').waitFor()
  await point()
  await expect(readout).toHaveText(/^20\.0 m\/s away {4}[\d.]+ km at 90° /)
  await expect(unit).toHaveText('m/s')
  expect(errors).toEqual([])
  await app.close()
})

test('a change of view rewrites the reading under a pointer that rests on the map', async () => {
  // 20 m/s away from the radar, everywhere: 45 mph, 39 knots.
  const view = { products: ['CLEAN' as const], units: { speed: 'kt' as const, distance: 'km' as const } }
  const { app, page, errors } = await openFake({ ...at(KTLX, hot), answers: { CLEAN: { code: 24_500, scale: 100, offset: 22_500 } }, view }, { waitFor: 'made-KTLX|CLEAN|0' })
  const box = (await page.locator('#map').boundingBox())!
  const [readout, reading] = [page.getByTestId('readout'), page.getByTestId('reading-0')]
  const [x, y] = [box.x + box.width / 2 + 150, box.y + box.height / 2]
  await page.mouse.move(x, y)
  const full = /^39 kt away \(20\.0 m\/s\) {4}[\d.]+ km at 90° {4}beam [\d,]+ ft MSL$/
  await expect(readout).toHaveText(full)
  /** With the keyboard only, so that the pointer stays where it is. The menu must not open under it either. */
  const press = async (button: string) => {
    await page.getByTestId('product-open').focus()
    await page.keyboard.press('Enter')
    const menu = (await page.getByTestId('product-pop').boundingBox())!
    expect(x > menu.x + menu.width || y < menu.y).toBe(true)
    await page.getByTestId(button).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId(button)).toHaveAttribute('aria-pressed', 'true')
    await page.keyboard.press('Escape')
  }
  // The simple view never has the units of the full view, and the full view never keeps the simple view's sentence.
  await press('mode-simple')
  await expect(readout).toHaveText(/^Moving away from the radar at 45 mph {4}\d+ mi from the radar$/)
  await expect(reading).toHaveText('Moving away from the radar at 45 mph')
  await press('mode-full')
  await expect(readout).toHaveText(full)
  await expect(reading).toHaveText('39 kt away (20.0 m/s)')
  expect(errors).toEqual([])
  await app.close()
})

test('the help of Possible debris gives its range in the unit of distances', async () => {
  const { app, page, errors } = await openFake(at(KTLX, hot), ready)
  const [help, debris] = [page.getByTestId('card-help'), page.getByTestId('product-DEBRIS')]
  const lookAt = async () => {
    await page.getByTestId('product-open').click()
    await debris.hover()
  }
  // In miles at first, as it has always been.
  await lookAt()
  await expect(help).toHaveText(infoOf('DEBRIS').help)
  await expect(help).toContainText('it works between 3 and 80 miles from the radar.')
  await page.keyboard.press('Escape')
  // The unit of speeds is not the one of distances.
  await setUnit(page, 'speed-kt')
  await lookAt()
  await expect(help).toContainText('between 3 and 80 miles from the radar')
  await page.keyboard.press('Escape')
  await setUnit(page, 'distance-km')
  await lookAt()
  await expect(help).toContainText('it works between 5 and 130 kilometers from the radar.')
  await expect(help).not.toContainText('miles')
  // Once it is chosen, its card follows a change of unit at once.
  await debris.click()
  await expect(page.getByTestId('product-open')).toHaveText('Possible debris')
  await page.getByTestId('product-open').click()
  await expect(help).toContainText('between 5 and 130 kilometers from the radar')
  await page.getByTestId('distance-nmi').click()
  await expect(help).toContainText('it works between 3 and 70 nautical miles from the radar.')
  await expect(help).not.toContainText('kilometers')
  // The card still keeps room for its longest text, so the list above it does not move.
  expect(await help.evaluate((e) => e.scrollHeight <= e.clientHeight + 1)).toBe(true)
  await page.keyboard.press('Escape')
  expect(errors).toEqual([])
  await app.close()
})

test('the distance is the one over the ground, at a steep angle too', async () => {
  const { app, page } = await openFake(at(KTLX, { ...hot, elevationDeg: 19.5 }), ready)
  const box = (await page.locator('#map').boundingBox())!
  const [dx, dy] = [80, -50]
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy)
  const world = 512 * 2 ** 7
  const lon = KTLX.lon + (dx / world) * 360
  const lat = (Math.atan(Math.sinh(Math.asinh(Math.tan((KTLX.lat * Math.PI) / 180)) - (dy / world) * 2 * Math.PI)) * 180) / Math.PI
  const ground = rangeAzimuth(KTLX, { lat, lon }).rangeKm
  // Along the beam it is more than a mile longer, which the reading must not show.
  expect((slantRangeKm(ground, 19.5, KTLX.elevM / 1000) - ground) / KM_PER_MILE).toBeGreaterThan(1.5)
  expect(Math.abs(place(await readout(page)).miles - ground / KM_PER_MILE)).toBeLessThan(0.4)
  // The simple view rounds the same distance.
  await setSimple(page, true)
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy)
  await expect(page.getByTestId('readout')).toHaveText(new RegExp(` ${(ground / KM_PER_MILE).toFixed(0)} mi from the radar$`))
  await app.close()
})

test('raw velocity says the limit of the beam under the pointer', async () => {
  const { app, page, errors } = await openFake(at(KTLX, hot), ready)
  // 20 m/s away everywhere. Beams to the east can measure up to 26.4 m/s, beams to the west up to 32.1 m/s.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('radar:product')
    ipcMain.handle('radar:product', (_e, _scan: string, _tilt: number, product: string) => ({
      picture: {
        sweep: {
          moment: product, elevationDeg: 0.5, startMs: Date.now() - 60_000, azWidthDeg: 1, azimuthsDeg: Float32Array.from({ length: 360 }, (_, i) => i + 0.5),
          // Nothing to the north, where no limit is given either.
          gateCount: 1000, firstGateKm: 2.125, gateKm: 0.25, scale: 2, offset: 129, raw: new Uint16Array(360 * 1000).fill(169).fill(0, 0, 45 * 1000).fill(0, 315 * 1000),
          ...(product === 'VEL' ? { nyquistMs: Float32Array.from({ length: 360 }, (_, i) => (i < 180 ? 26.4 : 32.1)) } : {}),
        },
      },
    }))
  })
  const box = (await page.locator('#map').boundingBox())!
  const [east, west] = [box.x + box.width / 2 + 150, box.x + box.width / 2 - 150]
  const readout = page.getByTestId('readout')
  await pick(page, 'VEL')
  await page.locator('body[data-drawn="made-KTLX|VEL|0"]').waitFor()
  await page.mouse.move(east, box.y + box.height / 2)
  await expect(readout).toHaveText(/^45 mph away \(20\.0 m\/s\) {4}limit 59 mph \(26\.4 m\/s\) {4}[\d.]+ mi at 90° {4}beam [\d,]+ ft MSL$/)
  await page.mouse.move(west, box.y + box.height / 2)
  await expect(readout).toHaveText(/^45 mph away \(20\.0 m\/s\) {4}limit 72 mph \(32\.1 m\/s\) {4}[\d.]+ mi at 270° {4}/)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 150)
  await expect(readout).toHaveText(/^No data {4}[\d.]+ mi at (0|360)° {4}/)
  // The limit is in the unit of speeds, with the measured meters per second behind it, or alone when that is the unit.
  await setUnit(page, 'speed-kt')
  await page.mouse.move(east, box.y + box.height / 2)
  await expect(readout).toHaveText(/^39 kt away \(20\.0 m\/s\) {4}limit 51 kt \(26\.4 m\/s\) {4}[\d.]+ mi at 90° {4}beam [\d,]+ ft MSL$/)
  await setUnit(page, 'speed-m/s')
  await page.mouse.move(west, box.y + box.height / 2)
  await expect(readout).toHaveText(/^20\.0 m\/s away {4}limit 32\.1 m\/s {4}[\d.]+ mi at 270° {4}beam [\d,]+ ft MSL$/)
  await setUnit(page, 'speed-mph')
  // It fits in a small window too.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(900, 600))
  await page.waitForTimeout(400)
  const small = (await page.locator('#map').boundingBox())!
  await page.mouse.move(small.x + small.width / 2 + 150, small.y + small.height / 2)
  await expect(readout).toContainText('limit 59 mph (26.4 m/s)')
  expect(await readout.evaluate((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && e.scrollWidth <= e.clientWidth + 1 })).toBe(true)
  // Velocity with the folds taken out has no limit to speak of.
  await pick(page, 'CLEAN')
  await page.locator('body[data-drawn="made-KTLX|CLEAN|0"]').waitFor()
  await page.mouse.move(small.x + small.width / 2 + 150, small.y + small.height / 2)
  await expect(readout).toContainText('45 mph away')
  await expect(readout).not.toContainText('limit')
  // The simple view has no raw velocity, and its wind has no limit either.
  await setSimple(page, true)
  await page.keyboard.press('3')
  await page.locator('body[data-drawn="made-KTLX|CLEAN|0"]').waitFor()
  await page.mouse.move(small.x + small.width / 2 + 150, small.y + small.height / 2)
  await expect(readout).toHaveText(/^Moving away from the radar at 45 mph {4}\d+ mi from the radar$/)
  expect(errors).toEqual([])
  await app.close()
})

test('the reading says where the map draws nothing, and follows the lowest value shown', async () => {
  // -5 dBZ everywhere, under the 5 dBZ that the palette starts at.
  const { app, page, errors } = await openFake(at(KTLX, { code: 56 }), ready)
  const weakest = colorAt(PALETTES.REF, -5)
  const read = async (x: number) => {
    await page.mouse.move(x, 300)
    return page.getByTestId('readout')
  }
  expect(await countOf(app, page, weakest)).toBe(0)
  await expect(await read(700)).toHaveText(/^-5\.0 dBZ \(not drawn\) {4}[\d.]+ mi at \d+°/)
  await setSimple(page, true)
  await expect(await read(702)).toHaveText(/^Too weak to be drawn {4}\d+ mi from the radar$/)
  await expect(page.getByTestId('reading-0')).toHaveText('Too weak to be drawn')
  // Drawn from -10 dBZ on, the same echo is on the map and has its name again.
  await setSimple(page, false)
  await page.getByTestId('colors-open').click()
  await page.getByTestId('colors-lowest').fill('-10')
  await page.getByTestId('colors-lowest').press('Enter')
  await expect.poll(() => countOf(app, page, weakest)).toBeGreaterThan(100_000)
  await expect(await read(700)).toHaveText(/^-5\.0 dBZ {4}[\d.]+ mi at \d+°/)
  await page.getByTestId('colors-close').click()
  await setSimple(page, true)
  await expect(await read(702)).toHaveText(/^Very weak echo: drizzle, flurries, or not weather at all {4}\d+ mi from the radar$/)
  // The weakest color made fully see-through: the map is clear there again, and the reading says so,
  // though -5 dBZ is above the lowest value shown.
  await setSimple(page, false)
  await page.getByTestId('colors-open').click()
  await page.getByTestId('stop-alpha-0').fill('0')
  await page.getByTestId('stop-alpha-0').press('Enter')
  await expect.poll(() => countOf(app, page, weakest)).toBe(0)
  await expect(await read(704)).toHaveText(/^-5\.0 dBZ \(not drawn\) {4}[\d.]+ mi at \d+°/)
  await page.getByTestId('colors-close').click()
  await setSimple(page, true)
  await expect(await read(706)).toHaveText(/^Not drawn in these colors {4}\d+ mi from the radar$/)
  await expect(page.getByTestId('reading-0')).toHaveText('Not drawn in these colors')
  expect(errors).toEqual([])
  await app.close()
})

test('the readout stays right while the map is dragged', async () => {
  const { app, page } = await openFake(at(KTLX, hot), ready)
  const box = (await page.locator('#map').boundingBox())!
  const [x, y] = [box.x + box.width / 2 + 50, box.y + box.height / 2]
  await page.mouse.move(x, y)
  const before = place(await readout(page))
  await page.mouse.down()
  await page.mouse.move(x + 200, y, { steps: 10 })
  await page.waitForTimeout(300) // Long enough that letting go does not make it glide.
  const during = place(await readout(page))
  await page.mouse.up()
  await page.waitForTimeout(600)
  const after = place(await readout(page))
  for (const now of [during, after]) {
    expect(Math.abs(now.miles - before.miles)).toBeLessThan(2) // The same ground is under the cursor.
    expect(Math.abs(now.deg - before.deg)).toBeLessThan(6)
  }
  await app.close()
})

test('the age keeps counting when nothing new arrives', async () => {
  const { app, page } = await openFake(at(KTLX, { ...hot, minutesOld: 9.9 }), ready)
  await expect(page.getByTestId('scan-age')).toHaveText('9 min old')
  await expect(page.getByTestId('scan-age')).toHaveText('10 min old', { timeout: 15_000 })
  await expect(page.getByTestId('scan-age')).toHaveAttribute('data-level', 'aging')
  await app.close()
})

test('an old scan never looks fresh when the PC clock is moved', async () => {
  const { app, page } = await openFake(at(KTLX, { ...hot, minutesOld: 65.4 }), ready)
  await expect(page.getByTestId('scan-age')).toHaveText('STALE: 1 h 5 min old')
  await page.evaluate(() => { const real = Date.now.bind(Date); Date.now = () => real() - 3_600_000 })
  await page.waitForTimeout(6000) // The age is worked out again every 5 seconds.
  await expect(page.getByTestId('scan-age')).toHaveText('STALE: 1 h 5 min old')
  await app.close()
})

test('problems are shown in full, at every window size', async () => {
  const site = { ...KTLX, name: 'Eureka (Bunker Hill)' }
  const { app, page } = await openFake({ ...at(KTLX, { code: 9, scale: 2, offset: 129, minutesOld: 25, antennaM: 5000 }), sites: [site] }, ready)
  const problem = 'The newest scan is damaged or incomplete. Showing the one before it.'
  await sendStatus(app, { site: 'KTLX', problem, scan: { ...scanInfo('KTLX'), id: 'made-KTLX' } })
  await pick(page, 'VEL')
  await page.locator('body[data-drawn="made-KTLX|VEL|0"]').waitFor()
  for (const [width, height] of [[1440, 900], [1280, 800], [900, 600]] as const) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setSize(size.width, size.height), { width, height })
    await page.waitForTimeout(400)
    const box = (await page.locator('#map').boundingBox())!
    await page.mouse.move(box.x + box.width / 2 + 150, box.y + box.height / 2 + 30)
    await expect(page.getByTestId('notice')).toHaveText(problem)
    await expect(page.getByTestId('readout')).toContainText('ft MSL')
    const wrong = await page.evaluate(() => {
      const parts = ['notice', 'scan-age', 'readout', 'legend-low', 'legend-high', 'legend-bar'].map((id) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!)
      const cut = parts.filter((p) => { const r = p.getBoundingClientRect(); return r.width === 0 || r.left < 0 || r.right > innerWidth || p.scrollWidth > p.clientWidth + 1 && p.clientWidth > 0 })
      const bar = document.querySelector('#status')!
      const [a, b] = ['#experimental', '.maplibregl-ctrl-attrib'].map((s) => document.querySelector(s)!.getBoundingClientRect())
      const covered = a!.right > b!.left && a!.bottom > b!.top && a!.top < b!.bottom
      return { cut: cut.map((p) => p.dataset['testid']), barOverflow: bar.scrollWidth - bar.clientWidth, covered }
    })
    expect({ width, ...wrong }).toEqual({ width, cut: [], barOverflow: 0, covered: false })
  }
  await app.close()
})

test('a new site starts empty, without the old scan time, age or reading', async () => {
  const { app, page } = await openFake({ ...at(KTLX, hot), scans: { KTLX: hot, KVNX: { ...hot, silent: true } } }, ready)
  const box = (await page.locator('#map').boundingBox())!
  const p = pixelOf(KVNX.lon, KVNX.lat, { center: [KTLX.lon, KTLX.lat], zoom: 7 }, box.width, box.height)
  await page.mouse.move(box.x + p.x, box.y + p.y)
  await expect(page.getByTestId('readout')).toContainText('dBZ')
  await page.mouse.click(box.x + p.x, box.y + p.y)
  await expect(page.getByTestId('site-id')).toHaveText('KVNX')
  for (const id of ['scan-time', 'scan-age', 'readout']) await expect(page.getByTestId(id)).toHaveText('')
  // The chosen site is marked.
  await expect.poll(async () => (await pixelsOf(app, page, [255, 255, 255])).pixels.filter(([x, y]) => Math.hypot(x - p.x, y - p.y) < 12).length).toBeGreaterThan(15)
  await app.close()
})

test('a newer scan of the same site replaces the old one', async () => {
  const { app, page } = await openFake(at(KTLX, hot), ready)
  await app.evaluate(() => Object.assign((globalThis as any).feed.scans, { 'KTLX-newer': { code: 116 } }))
  await sendStatus(app, { site: 'KTLX', scan: { ...scanInfo('KTLX'), id: 'made-KTLX-newer' } })
  await page.locator('body[data-drawn="made-KTLX-newer|REF|0"]').waitFor()
  expect(await countOf(app, page, MILD)).toBeGreaterThan(50_000)
  expect(await countOf(app, page, HOT)).toBe(0)
  await app.close()
})

test('buttons, keys and legend name what is drawn', async () => {
  const { app, page } = await openFake(at(KTLX, hot), ready)
  await page.keyboard.press('2')
  await page.locator('body[data-drawn="made-KTLX|CLEAN|0"]').waitFor()
  await tiltTo(page, 1)
  await page.locator('body[data-drawn="made-KTLX|CLEAN|1"]').waitFor()
  expect(await page.locator('#tilts button').allInnerTexts()).toEqual(['0.5°', '1.5°'])
  expect(await page.locator('#tilts [aria-pressed="true"]').allInnerTexts()).toEqual(['1.5°'])
  expect(await page.locator('#product-list [aria-pressed="true"] > span').allInnerTexts()).toEqual(['Velocity'])
  const ends = await page.getByTestId('legend-bar').evaluate((c: HTMLCanvasElement) =>
    [0, c.width - 1].map((x) => [...c.getContext('2d')!.getImageData(x, 0, 1, 1).data.slice(0, 3)]))
  expect(ends).toEqual([[...colorAt(PALETTES.CLEAN, -60)], [...colorAt(PALETTES.CLEAN, 60)]])
  await app.close()
})

test('the far northern edge of an Alaskan sweep is drawn', async () => {
  const rows = [...Array.from({ length: 10 }, (_, i) => i), ...Array.from({ length: 10 }, (_, i) => 350 + i)]
  const gates = Array.from({ length: 60 }, (_, i) => 1770 + i)
  const { app, page } = await openFake(at(PAEC, { ...hot, gates: 1832, lit: { rows, gates } }), { waitFor: 'made-PAEC|REF|0' })
  await page.locator('#view canvas').focus()
  for (let i = 0; i < 3; i++) { await page.keyboard.press('-'); await page.waitForTimeout(450) }
  await expect.poll(async () => (await pixelsOf(app, page, HOT)).pixels.length).toBeGreaterThan(200)
  await app.close()
})

test('losing the graphics context before the radar list arrives does no harm', async () => {
  const { app, page } = await openFake({ sites: [], last: null, scans: {} })
  await app.evaluate((_electron, feed) => Object.assign((globalThis as any).feed, feed), { ...at(KTLX, hot), sitesFail: 1 })
  await page.reload()
  await expect(page.getByTestId('notice')).toContainText(/list of radars/i)
  await page.evaluate(() => {
    const gl = document.querySelector<HTMLCanvasElement>('#view canvas')!.getContext('webgl2')!
    ;(globalThis as any).loss = gl.getExtension('WEBGL_lose_context')
    ;(globalThis as any).loss.loseContext()
  })
  await expect(page.getByTestId('map-notice')).toContainText(/graphics/i)
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await expect(page.getByTestId('site-id')).toHaveText('KTLX')
  await page.evaluate(() => (globalThis as any).loss.restoreContext())
  await expect(page.getByTestId('map-notice')).toBeHidden()
  await expect.poll(() => countOf(app, page, HOT)).toBeGreaterThan(50_000)
  await changeFeed(app, 'KTLX', { code: 116 })
  await tiltTo(page, 1)
  await expect.poll(() => countOf(app, page, MILD)).toBeGreaterThan(50_000)
  await app.close()
})

test('a click near radars picks the nearest one, also past the date line', async () => {
  const west = { ...KTLX, id: 'KAAA', lat: 36.25, lon: -86.56 }
  const east = { ...KTLX, id: 'KBBB', lat: 36.74, lon: -87.28 }
  const far = { ...PAEC, id: 'PZZZ', lat: 45, lon: 178 }
  const { app, page } = await openFake({ sites: [west, east, far], last: null, scans: {} })
  const box = (await page.locator('#map').boundingBox())!
  const click = async (lon: number, lat: number, view: { center: [number, number]; zoom: number }, dx = 0, dy = 0) => {
    const p = pixelOf(lon, lat, view, box.width, box.height)
    await page.mouse.click(box.x + p.x + dx, box.y + p.y + dy)
  }
  // Out to zoom 3, where the first two are about 10 pixels apart.
  const { HOME_VIEW } = await import('../src/shared/view')
  await page.locator('#view canvas').focus()
  const steps = Math.ceil(HOME_VIEW.zoom - 3)
  for (let i = 0; i < steps; i++) { await page.keyboard.press('-'); await page.waitForTimeout(450) }
  const view = { center: HOME_VIEW.center as [number, number], zoom: 3 }
  await click(east.lon, east.lat, view, -8, -2) // Near, not on it.
  await expect(page.getByTestId('site-id')).toHaveText('KBBB')
  await expect(page.locator('#view canvas')).toBeVisible()
  await page.waitForTimeout(2500) // It zooms in on the first pick.
  await expect.poll(() => countOf(app, page, [0xc3, 0xce, 0xd3])).toBeGreaterThan(10) // Radar names are drawn.
  const close = { center: [east.lon, east.lat] as [number, number], zoom: 7 }
  await click(west.lon, west.lat, close, 3, -2) // Lands only if the map really moved to zoom 7.
  await expect(page.getByTestId('site-id')).toHaveText('KAAA')
  await app.close()
})

test('leaving the map clears the reading, and the legend and notices never block it', async () => {
  const { app, page } = await openFake(at(KTLX, { ...hot, gates: 1840, minutesOld: 25 }), ready) // Reaches the corner.
  const legend = (await page.locator('.legend').boundingBox())!
  await page.mouse.move(legend.x + 20, legend.y + 8)
  await expect(page.getByTestId('readout')).toContainText('dBZ')
  await page.getByTestId('product-open').hover()
  await expect(page.getByTestId('readout')).toHaveText('')
  expect(await page.getByTestId('scan-age').evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(238, 99, 82)')
  await page.keyboard.press(']')
  await page.locator('body[data-drawn="made-KTLX|REF|1"]').waitFor()
  await page.keyboard.press('[')
  await page.locator('body[data-drawn="made-KTLX|REF|0"]').waitFor()
  await app.close()
})
