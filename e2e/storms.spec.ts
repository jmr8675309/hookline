import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { colorOf, type Alert } from '../src/core/alerts'
import { colorAt, PALETTES } from '../src/core/colors'
import type { Rotation, Storm } from '../src/shared/api'
import { rangeAzimuth } from '../src/core/geometry'
import { infoOf } from '../src/core/products/catalog'
import { averageMotion, describeMotion } from '../src/core/products/motion'
import { countOf, KTLX, KVNX, openFake, pick, saved, sendStatus, sendStorms, setSimple, setUnit, type FakeFeed, pixelsOf } from './fake'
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
// Exact by definition: NIST Special Publication 811 (2008), appendix B.8. 1 mile = 1609.344 m, 1 nautical mile = 1852 m.
const KM_PER_MILE = 1.609344
const KM_PER_NAUTICAL_MILE = 1.852
/** The radar picture these tests draw: 32 dBZ everywhere. */
const RAIN = colorAt(PALETTES.REF, (130 - 66) / 2)

/** How much is written beside a storm on the map: the pixels just left of its mark that are not the radar picture's color. */
async function written(app: ElectronApplication, page: Page, lon: number, lat: number): Promise<number> {
  const [x, y] = await at(page, lon, lat)
  // The whole window, cut afterwards. See `scanMap`.
  const png = (await page.screenshot({ scale: 'css' })).toString('base64')
  const cut = { x: Math.round(x) - 60, y: Math.round(y) - 18, width: 51, height: 36 }
  return app.evaluate(({ nativeImage }, { png, cut, color }) => {
    const b = nativeImage.createFromBuffer(Buffer.from(png, 'base64')).crop(cut).toBitmap()
    let count = 0
    for (let i = 0; i < b.length; i += 4) if (Math.abs(b[i + 2]! - color[0]!) > 12 || Math.abs(b[i + 1]! - color[1]!) > 12 || Math.abs(b[i]! - color[2]!) > 12) count++
    return count
  }, { png, cut, color: [...RAIN] })
}
const ROTATION = [255, 79, 216]
const TVS = [255, 47, 47]

test('storms are drawn over the radar, and a click opens the details', async () => {
  const { app, page, errors } = await open()
  const before = await countOf(app, page, WHITE)
  await sendStorms(app, { site: 'KTLX', storms: [storm('A1', -98.2, 34.6, 52)], rotations: [spin('A1', -98.2, 34.6, 7)] })
  await expect.poll(() => countOf(app, page, WHITE)).toBeGreaterThan(before + 40)
  expect(await countOf(app, page, ROTATION)).toBeGreaterThan(100)
  await expect(page.getByTestId('storms-open')).toHaveText('Storms 1')
  // The list says which scan the storms are from, with the zone of that time.
  await page.getByTestId('storms-open').click()
  const zone = await page.evaluate(() => new Intl.DateTimeFormat([], { timeZoneName: 'short' }).formatToParts(Date.now()).find((p) => p.type === 'timeZoneName')!.value)
  await expect(page.getByTestId('storm-note')).toContainText(` ${zone} scan of KTLX.`)
  await page.getByTestId('storms-close').click()
  await page.mouse.click(...(await at(page, -98.2, 34.6)))
  // As the radar reports it: where the storm comes from, in degrees.
  await expect(page.getByTestId('storm')).toContainText('Moving from 225° at 46 mph')
  await expect(page.getByTestId('storm')).toContainText('Strongest echo: 52 dBZ')
  await expect(page.getByTestId('storm')).toContainText('strength 7 of 25')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('storms')).toBeHidden()
  expect(errors).toEqual([])
  await app.close()
})

test('the simple view speaks of storms in plain words, in the list, in the details and on the map', async () => {
  const { app, page, errors } = await open()
  const hail = { chance: 80, severeChance: 30, maxInches: 1.25, under: false }
  // Each where the map has no name of its own, which a storm's code would give way to.
  const plain = [storm('A1', -98.87, 36.05, 52), storm('B2', -96.29, 34.48, 60), storm('C3', -95.74, 35.69, 48)]
  const [panel, items, one] = [page.getByTestId('storms'), page.getByTestId('storm-item'), page.getByTestId('storm')]
  // Radar terms that the simple view must not use, and the radar's codes for storms.
  const terms = /dBZ|VIL|TVS|kg\/m|strength|of 25|\b[A-Z]\d\b|[Ss]evere/
  await sendStorms(app, { site: 'KTLX', storms: plain })
  await expect(page.getByTestId('storms-open')).toHaveText('Storms 3')
  // Each storm has its code beside it on the map. The simple view leaves the codes out.
  const beside = () => Promise.all(plain.map((s) => written(app, page, s.lon, s.lat)))
  await expect.poll(async () => Math.min(...(await beside()))).toBeGreaterThan(40)
  await page.waitForTimeout(600)
  const coded = await beside()
  await setSimple(page, true)
  await expect.poll(async () => Math.max(...(await beside()).map((n, i) => n - coded[i]!))).toBeLessThan(-40)
  await page.waitForTimeout(600)
  const bare = await beside()
  // Hail size and a tornado signature stay on the map, in plain words. The third storm has neither, and stays bare.
  const marked = [{ ...plain[0]!, details: { ...plain[0]!.details!, hail, vil: 45 } }, { ...plain[1]!, details: { ...plain[1]!.details!, tvs: true } }, plain[2]!]
  const turning = [{ ...spin('A1', -98.87, 36.05, 7), lowLevel: true }]
  await sendStorms(app, { site: 'KTLX', storms: marked })
  await expect.poll(async () => Math.min(...(await beside()).slice(0, 2).map((n, i) => n - bare[i]!))).toBeGreaterThan(80)
  const named = await beside()
  console.log(`pixels written beside three storms: with codes ${coded}, without ${bare}, with hail and a tornado signature named ${named}`)
  expect(Math.abs(named[2]! - bare[2]!)).toBeLessThan(10)
  await sendStorms(app, { site: 'KTLX', storms: marked, rotations: turning })

  await page.getByTestId('storms-open').click()
  await expect(panel.locator('.kinds label span')).toHaveText(['Storms and their paths', 'Weaker storms', 'Hail, 50% chance or more', 'Strong rotation, and possible tornado rotation', 'Weaker rotation'])
  await expect(items.locator('strong')).toHaveText(['Strong storm', 'Strong storm', 'Strong storm'])
  await expect(items.nth(0).locator('small')).toHaveText('Possible tornado rotation, as flagged by the radar\'s software')
  await expect(items.nth(1).locator('small')).toHaveText('Strong rotation seen by the radar, Hail 80% chance')
  await expect(items.nth(1).locator('span')).toHaveText('Moving northeast at 46 mph')
  expect(await panel.innerText()).not.toMatch(terms)
  await items.nth(1).click()
  await expect(one.locator('h3')).toHaveText('Strong storm')
  await expect(one.locator('li')).toHaveText(['Moving northeast at 46 mph', 'Top: 30,000 ft', 'Hail: 80% chance, up to 1.25 in', 'Strong rotation seen by the radar, near the ground, spinning at up to 46 mph'])
  await expect(one.locator('small')).toHaveText('Found by the radar\'s own software, which can miss things or be wrong.')
  expect(await panel.innerText()).not.toMatch(terms)
  await page.getByTestId('storms-back').click()
  await items.nth(0).click()
  await expect(page.getByTestId('storm-tvs')).toHaveText('Possible tornado rotation, as flagged by the radar\'s software. This is not proof of a tornado, and tornadoes also happen without it.')
  expect(await panel.innerText()).not.toMatch(terms)
  // A storm that is gone is not called by its code either.
  await sendStorms(app, { site: 'KTLX', storms: marked.slice(0, 1), rotations: [] })
  await expect(page.getByTestId('storm-gone')).toHaveText('That storm is not in the newest scan.')

  // The full view is as it was, without closing the panel.
  await sendStorms(app, { site: 'KTLX', storms: marked, rotations: turning })
  await setSimple(page, false)
  await expect(panel.locator('.kinds label span')).toHaveText(['Storm tracks', 'Weaker storms, under 45 dBZ', 'Hail, 50% chance or more', 'Rotation, strength 5 or more, and TVS', 'Weaker rotation'])
  await expect(items.locator('strong')).toHaveText(['B2, 60 dBZ', 'A1, 52 dBZ', 'C3, 48 dBZ'])
  await expect(items.nth(0).locator('small')).toHaveText('Tornado signature')
  await expect(items.nth(1).locator('small')).toHaveText('Rotation strength 7, Hail 80%')
  await items.nth(1).click()
  await expect(one.locator('h3')).toHaveText('Storm A1')
  await expect(one.locator('li')).toHaveText([
    'Moving from 225° at 46 mph', 'Strongest echo: 52 dBZ', 'Top: 30,000 ft', 'Water in the storm (VIL): 45 kg/m²',
    'Hail: 80% chance, up to 1.25 in. Severe hail: 30%', 'Rotation: strength 7 of 25, near the ground, up to 46 mph, base 5,000 ft',
  ])
  // The view can change while a storm is open.
  await setSimple(page, true)
  await expect(one.locator('h3')).toHaveText('Strong storm')
  await expect(one).not.toContainText('dBZ')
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

test('the list speaks of rotation only while the map shows it, in both views', async () => {
  const { app, page, errors } = await open()
  const items = page.getByTestId('storm-item')
  const said = (i: number) => items.nth(i).locator('small')
  /** The colored edge of a row: red for a tornado signature. */
  const edge = (i: number) => items.nth(i).evaluate((item) => (item as HTMLElement).style.getPropertyValue('--kind'))
  const storms = [storm('A1', -98.2, 34.6, 52), storm('B2', -97, 34.5, 50)]
  // A1 turns weakly, and "Weaker rotation" starts off: nothing marks it on the map.
  await sendStorms(app, { site: 'KTLX', storms, rotations: [spin('A1', -98.2, 34.6, 2), spin('B2', -97, 34.5, 9)] })
  await page.getByTestId('storms-open').click()
  await expect(items.locator('strong')).toHaveText(['B2, 50 dBZ', 'A1, 52 dBZ'])
  await expect(said(0)).toHaveText('Rotation strength 9')
  await expect(said(1)).toHaveCount(0)
  await setSimple(page, true)
  await expect(said(0)).toHaveText('Strong rotation seen by the radar')
  await expect(said(1)).toHaveCount(0)
  await page.getByTestId('part-weakRotation').check()
  await expect(said(1)).toHaveText('Weaker rotation seen by the radar')
  await setSimple(page, false)
  await expect(said(1)).toHaveText('Rotation strength 2')

  // With "Rotation" off a tornado signature leaves the map, and the row loses its words and its red edge together.
  await sendStorms(app, { site: 'KTLX', storms, rotations: [spin('A1', -98.2, 34.6, 12, true)] })
  await expect(items.locator('strong')).toHaveText(['A1, 52 dBZ', 'B2, 50 dBZ'])
  await expect(said(0)).toHaveText('Tornado signature, Rotation strength 12')
  expect(await edge(0)).toBe('var(--alarm)')
  await expect.poll(() => countOf(app, page, TVS)).toBeGreaterThan(100)
  await page.getByTestId('part-rotation').uncheck()
  await expect(said(0)).toHaveCount(0)
  expect(await edge(0)).toBe('transparent')
  await expect.poll(() => countOf(app, page, TVS)).toBeLessThan(20)
  await setSimple(page, true)
  await expect(items.locator('strong')).toHaveText(['Strong storm', 'Strong storm'])
  await expect(said(0)).toHaveCount(0)
  expect(errors).toEqual([])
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

test('storm-relative velocity takes out a chosen storm\'s movement or a typed one, says whose, and goes back in one click', async () => {
  test.setTimeout(90_000)
  // How the storms moved at two past scans. B2 was not there yet at the older one, and A1 had no movement then.
  const motions = {
    'past-10': { fromDeg: 270, ms: 10, storms: { A1: { fromDeg: 180, ms: 5 }, B2: { fromDeg: 270, ms: 15 } } },
    'past-20': { fromDeg: 270, ms: 10, storms: { C3: { fromDeg: 270, ms: 10 } } },
  } as unknown as FakeFeed['motions']
  const past = [{ minutesOld: 20, code: 130 }, { minutesOld: 10, code: 130 }, { minutesOld: 1, code: 130 }]
  // Velocity from Hookline has 16-bit codes. 10 m/s away from the radar, everywhere.
  const { app, page, errors } = await open({ past, motions, answers: { CLEAN: { code: 23_500, scale: 100, offset: 22_500 } } })
  const [a1, b2] = [{ fromDeg: 180, knots: 40 }, { fromDeg: 270, knots: 20 }]
  const tracked = [storm('A1', -98.2, 34.6, 52, { movement: a1 }), storm('B2', -97, 34.5, 50, { movement: b2 }), storm('N0', -96.5, 35.5, 48, { movement: null })]
  await sendStorms(app, { site: 'KTLX', storms: tracked })
  const [heading, now, use] = [page.getByTestId('heading-0'), page.getByTestId('movement-now'), page.getByTestId('storm-use')]
  const useOf = (id: string) => page.locator(`[data-testid="storm-use"][data-key="${id}"]`)
  const readout = page.getByTestId('readout')
  const box = (await page.locator('#map').boundingBox())!
  // As the full view writes a movement: where it comes from in degrees, in miles per hour until another unit is chosen.
  const average = describeMotion(averageMotion([a1, b2])!, 'mph')
  expect(average).toMatch(/^from \d+° at \d+ mph$/)

  // Nothing is offered while no map shows storm-relative velocity.
  await page.getByTestId('storms-open').click()
  await expect(page.getByTestId('storm-item')).toHaveCount(3)
  await expect(use).toHaveCount(0)
  await expect(page.getByTestId('movement')).toHaveCount(0)

  await pick(page, 'SRV')
  await page.locator('body[data-drawn="made-KTLX|SRV|0"]').waitFor()
  await expect(heading).toContainText(`storm movement taken out: ${average}, average of 2 storms`)
  await expect(now).toHaveText(`Storm-relative velocity takes out the average movement of 2 storms, ${average}.`)
  await expect(page.getByTestId('movement-average')).toHaveCount(0)
  // Only a storm with a known movement can be chosen.
  await expect(use).toHaveCount(2)
  await expect(use).toHaveText(['Use this storm\'s movement', 'Use this storm\'s movement'])
  await expect(useOf('N0')).toHaveCount(0)
  // Due north of the radar, the average leaves almost nothing of the 10 m/s.
  await page.mouse.move(box.x + box.width / 2 - 200, box.y + box.height / 2 - 100)
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 100)
  await expect(readout).toContainText(/\(-0\.[23] m\/s\)/)

  // One storm, with the keyboard alone.
  await useOf('A1').focus()
  await page.keyboard.press('Enter')
  await expect(heading).toContainText('storm movement taken out: storm A1, from 180° at 46 mph')
  await expect(now).toHaveText('Storm-relative velocity takes out the movement of storm A1, from 180° at 46 mph.')
  await expect(useOf('A1')).toHaveAttribute('aria-pressed', 'true')
  await expect(useOf('B2')).toHaveAttribute('aria-pressed', 'false')
  await expect(useOf('A1')).toBeFocused()
  await expect(readout).toContainText('(-10.6 m/s)') // 10 m/s away, less 40 knots.

  // A past scan takes that storm's movement of its own time.
  await page.keyboard.press(',')
  await page.locator('body[data-drawn="past-10|SRV|loop"]').waitFor()
  await expect(heading).toContainText('storm movement taken out: storm A1, from 180° at 11 mph')
  await expect(now).toHaveText('Storm-relative velocity takes out the movement of storm A1, as it was at the time of each scan.')
  // Where the radar gave it none, the scan says so, and no other movement stands in.
  await page.keyboard.press(',')
  await expect(page.getByTestId('message-0')).toHaveText('The radar gave no movement for storm A1 at this scan, so this picture cannot be made. Under Storms you can take out the average instead.')
  await expect(heading).not.toContainText('taken out')
  // One click goes back to the average.
  await page.getByTestId('movement-average').click()
  await page.locator('body[data-drawn="past-20|SRV|loop"]').waitFor()
  await expect(heading).toContainText('storm movement taken out: from 270° at 22 mph, average of 1 storm')
  await expect(page.getByTestId('movement-average')).toHaveCount(0)
  await expect(use.and(page.locator('[aria-pressed="true"]'))).toHaveCount(0)
  await page.getByTestId('loop-live').click()
  await page.locator('body[data-drawn="made-KTLX|SRV|0"]').waitFor()
  await expect(heading).toContainText(`${average}, average of 2 storms`)
  // Pressing the storm's own button again does the same.
  await useOf('B2').click()
  await expect(heading).toContainText('storm movement taken out: storm B2, from 270° at 23 mph')
  await useOf('B2').click()
  await expect(heading).toContainText(`${average}, average of 2 storms`)

  // A typed movement, in the unit of speeds, which stands behind the box. The digits are text here, and do not choose a product.
  await expect(page.getByTestId('movement-unit')).toHaveText('mph')
  await expect(page.getByTestId('movement-speed')).toHaveAttribute('aria-label', 'Speed in miles per hour')
  await page.getByTestId('movement-from').fill('400')
  await page.getByTestId('movement-speed').fill('30')
  await page.getByTestId('movement-use').click()
  await expect(page.getByTestId('movement-error')).toHaveText('Type the direction it comes from, from 0 to 360 degrees.')
  await expect(heading).toContainText('average of 2 storms')
  await page.getByTestId('movement-from').fill('')
  await page.getByTestId('movement-from').pressSequentially('180')
  await page.getByTestId('movement-speed').fill('')
  await page.getByTestId('movement-speed').pressSequentially('46')
  await page.keyboard.press('Enter')
  await expect(heading).toContainText('storm movement taken out: typed by you, from 180° at 46 mph')
  await expect(heading.locator('b')).toHaveText('Storm-relative velocity')
  await expect(page.getByTestId('movement-error')).toHaveCount(0)
  await expect(now).toHaveText('Storm-relative velocity takes out the movement you typed, from 180° at 46 mph.')
  // The card of the picture does not speak of the average alone, which is not what is taken out now.
  await expect(page.getByTestId('card-help')).toContainText('their average, unless you choose or type one under Storms.')
  await expect(page.getByTestId('card-help')).not.toContainText('at that time')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 100)
  await expect(readout).toContainText('(-10.6 m/s)') // 10 m/s away, less 46 miles per hour.
  await expect(page.getByTestId('movement-from')).toHaveValue('180')
  // It needs no storms at all, and a past scan takes it too.
  await sendStorms(app, { site: 'KTLX', storms: [], timeMs: null })
  await page.waitForTimeout(300)
  await expect(heading).toContainText('typed by you, from 180° at 46 mph')
  await page.keyboard.press(',') // Still in the box, where a comma is text.
  await page.getByTestId('movement-use').focus()
  await page.keyboard.press(',')
  await page.locator('body[data-drawn="past-10|SRV|loop"]').waitFor()
  await expect(heading).toContainText('typed by you, from 180° at 46 mph')
  await page.getByTestId('loop-live').click()
  await page.getByTestId('movement-average').click()
  await expect(page.getByTestId('message-0')).toContainText('gives no storm movement right now')

  // A chosen storm that the radar stops tracking gives way to the average, and the panel says so.
  await sendStorms(app, { site: 'KTLX', storms: tracked })
  await useOf('B2').click()
  await expect(heading).toContainText('storm B2')
  // The simple view has no such picture. The choice is still there afterwards.
  await setSimple(page, true)
  await expect(page.getByTestId('movement')).toHaveCount(0)
  await expect(use).toHaveCount(0)
  await setSimple(page, false)
  await expect(heading).toContainText('storm movement taken out: storm B2, from 270° at 23 mph')
  await sendStorms(app, { site: 'KTLX', storms: tracked.slice(0, 1) })
  await expect(page.getByTestId('movement-lost')).toHaveText('Storm B2 is no longer tracked, so the average of all storms is taken out again.')
  await expect(heading).toContainText('storm movement taken out: from 180° at 46 mph, average of 1 storm')
  // The same choice inside a storm's details. Closing the panel puts the note away.
  await page.locator('[data-testid="storm-item"][data-key="A1"]').click()
  const inside = page.getByTestId('storm').getByTestId('storm-use')
  await expect(inside).toHaveAttribute('aria-pressed', 'false')
  await inside.click()
  await expect(inside).toHaveAttribute('aria-pressed', 'true')
  await expect(heading).toContainText('storm movement taken out: storm A1, from 180° at 46 mph')
  await expect(page.getByTestId('movement-lost')).toHaveCount(0)
  // Opening a storm zooms the map in on it. See the table's test for what the map server may answer then.
  expect(errors.filter((e) => !e.startsWith('Failed to load resource'))).toEqual([])
  await app.close()
})

test('the help for storm-relative velocity takes no more lines on the card than the help for another picture', async () => {
  const { app, page } = await open()
  await setSimple(page, false)
  await page.getByTestId('product-open').click()
  await page.getByTestId('product-SRV').hover()
  const srv = infoOf('SRV').help
  await expect(page.getByTestId('card-help')).toHaveText(srv)
  // The card keeps room for every text it can show. Each is laid out there, unseen, at the width of the card.
  const lines = await page.evaluate(() => [...document.querySelectorAll('#card > .room[data-row="help"]')].map((p) => {
    const all = document.createRange()
    all.selectNodeContents(p)
    return [p.textContent, new Set([...all.getClientRects()].map((line) => Math.round(line.top))).size] as const
  }))
  const of = (wanted: boolean) => lines.filter(([text]) => (text === srv) === wanted).map(([, count]) => count)
  expect(of(true)).toHaveLength(1)
  expect(of(false).length).toBeGreaterThan(10)
  expect(of(true)[0]).toBeGreaterThan(0)
  expect(of(true)[0], JSON.stringify(lines)).toBeLessThanOrEqual(Math.max(...of(false)))
  await app.close()
})

test('on a past scan, a picture made with a typed movement does not stay under another choice', async () => {
  // The movement of the storms at the past scan cannot be loaded, as when the feed cannot be reached.
  const past = [{ minutesOld: 20, code: 130 }, { minutesOld: 10, code: 130 }, { minutesOld: 1, code: 130 }]
  const { app, page } = await open({ past, motions: { 'past-10': 'fails' }, answers: { CLEAN: { code: 23_500, scale: 100, offset: 22_500 } } })
  await sendStorms(app, { site: 'KTLX', storms: [storm('A1', -98.2, 34.6, 52, { movement: { fromDeg: 180, knots: 40 } })] })
  await pick(page, 'SRV')
  await page.locator('body[data-drawn="made-KTLX|SRV|0"]').waitFor()
  const [heading, message] = [page.getByTestId('heading-0'), page.getByTestId('message-0')]
  await page.getByTestId('storms-open').click()
  await page.getByTestId('movement-from').fill('270')
  await page.getByTestId('movement-speed').fill('30')
  await page.getByTestId('movement-use').click()
  await expect(heading).toContainText('typed by you, from 270° at 30 mph')
  // A typed movement needs nothing from the feed, so the past scan has its picture.
  await page.getByTestId('movement-use').focus()
  await page.keyboard.press(',')
  await page.locator('body[data-drawn="past-10|SRV|loop"]').waitFor()
  await expect(heading).toContainText('typed by you, from 270° at 30 mph')
  // Back to the average, which this scan does not have: the typed picture goes, and the map says why.
  await page.getByTestId('movement-average').click()
  await expect(page.getByTestId('movement-now')).toHaveText('Storm-relative velocity takes out the average movement of all storms, as it was at the time of each scan.')
  await expect(message).toHaveText('Could not load the movement of the storms. Trying again.')
  await expect(heading).not.toContainText('taken out')
  // One storm's movement is not there either.
  await page.locator('[data-testid="storm-use"][data-key="A1"]').click()
  await expect(message).toHaveText('Could not load the movement of the storms. Trying again.')
  await page.getByTestId('movement-average').click()
  // The next try brings it.
  await app.evaluate(() => { (globalThis as any).feed.motions['past-10'] = { fromDeg: 270, ms: 10, storms: { A1: { fromDeg: 270, ms: 10 } } } })
  await expect(heading).toContainText('storm movement taken out: from 270° at 22 mph, average of 1 storm', { timeout: 15_000 })
  await expect(message).toBeHidden()
  await app.close()
})

test('a chosen storm is followed back only as far as the radar tracked it, since its code can have been another storm\'s before', async () => {
  // Oldest first. The storm that is A1 now was new 20 minutes ago, when the radar gave it no movement yet. Before that, another storm had the code. B2 was there all along.
  const [a1, b2] = [{ fromDeg: 180, ms: 5 }, { fromDeg: 270, ms: 15 }]
  const motions = {
    'past-40': { fromDeg: 90, ms: 20, storms: { A1: { fromDeg: 90, ms: 20 }, B2: b2 } },
    'past-30': { fromDeg: 90, ms: 20, storms: { A1: { fromDeg: 90, ms: 20 }, B2: b2 } },
    'past-20': { fromDeg: 270, ms: 15, storms: { B2: b2 } },
    'past-10': { fromDeg: 240, ms: 10, storms: { A1: a1, B2: b2 } },
  } as unknown as FakeFeed['motions']
  const past = [40, 30, 20, 10, 1].map((minutesOld) => ({ minutesOld, code: 130 }))
  const { app, page } = await open({ past, motions, answers: { CLEAN: { code: 23_500, scale: 100, offset: 22_500 } } })
  await sendStorms(app, { site: 'KTLX', storms: [storm('A1', -98.2, 34.6, 52, { movement: { fromDeg: 180, knots: 40 } }), storm('B2', -97, 34.5, 50, { movement: { fromDeg: 270, knots: 20 } })] })
  const [heading, message] = [page.getByTestId('heading-0'), page.getByTestId('message-0')]
  const useOf = (id: string) => page.locator(`[data-testid="storm-use"][data-key="${id}"]`)
  const lost = 'Storm A1 cannot be followed back to this scan, so this picture cannot be made. Under Storms you can take out the average instead.'
  await pick(page, 'SRV')
  await page.locator('body[data-drawn="made-KTLX|SRV|0"]').waitFor()
  await page.getByTestId('storms-open').click()
  await useOf('A1').click()
  await expect(heading).toContainText('storm movement taken out: storm A1, from 180° at 46 mph')
  // Its own movement of that time, as long as the radar had it.
  await page.keyboard.press(',')
  await page.locator('body[data-drawn="past-10|SRV|loop"]').waitFor()
  await expect(heading).toContainText('storm movement taken out: storm A1, from 180° at 11 mph')
  await page.keyboard.press(',')
  await expect(message).toHaveText('The radar gave no movement for storm A1 at this scan, so this picture cannot be made. Under Storms you can take out the average instead.')
  // Further back the code has a movement again, from the east at 45 mph. Nothing says that it is this storm's, so it is not taken out under its name.
  for (const scan of [2, 1]) {
    await page.keyboard.press(',')
    await expect(page.getByTestId('loop-track')).toHaveAttribute('aria-valuenow', String(scan)) // Of five: 30 and 40 minutes old.
    await expect(message).toHaveText(lost)
    await expect(heading).not.toContainText('taken out')
  }
  // A storm that the radar tracked through every scan keeps its picture all the way back.
  await useOf('B2').click()
  await page.locator('body[data-drawn="past-40|SRV|loop"]').waitFor()
  await expect(heading).toContainText('storm movement taken out: storm B2, from 270° at 34 mph')
  // And the average is one click away, as the sentence says.
  await useOf('A1').click()
  await expect(message).toHaveText(lost)
  await page.getByTestId('movement-average').click()
  await page.locator('body[data-drawn="past-40|SRV|loop"]').waitFor()
  await expect(heading).toContainText('storm movement taken out: from 90° at 45 mph, average of 2 storms')
  await app.close()
})

test('a chosen storm waits for the scans in between before an older scan is drawn under its name', async () => {
  // The scan in between cannot be loaded at first, so nothing says yet whether A1 was the same storm before it.
  const a1 = { fromDeg: 180, ms: 5 }
  const motions = { 'past-20': { ...a1, storms: { A1: a1 } }, 'past-10': 'fails' } as unknown as FakeFeed['motions']
  const past = [20, 10, 1].map((minutesOld) => ({ minutesOld, code: 130 }))
  const { app, page } = await open({ past, motions, answers: { CLEAN: { code: 23_500, scale: 100, offset: 22_500 } } })
  await sendStorms(app, { site: 'KTLX', storms: [storm('A1', -98.2, 34.6, 52, { movement: { fromDeg: 180, knots: 40 } })] })
  const [heading, message] = [page.getByTestId('heading-0'), page.getByTestId('message-0')]
  await pick(page, 'SRV')
  await page.locator('body[data-drawn="made-KTLX|SRV|0"]').waitFor()
  await page.getByTestId('storms-open').click()
  await page.getByTestId('storm-use').click()
  await expect(heading).toContainText('storm A1')
  await page.keyboard.press(',')
  await expect(message).toHaveText('Could not load the movement of the storms. Trying again.')
  await page.keyboard.press(',')
  await expect(page.getByTestId('loop-track')).toHaveAttribute('aria-valuenow', '1') // The oldest of three.
  await expect(message).toHaveText('Could not load the movement of the storms. Trying again.')
  await expect(heading).not.toContainText('taken out')
  // The next try brings it, and the older scan is drawn without anything else being pressed.
  await app.evaluate(() => { (globalThis as any).feed.motions['past-10'] = { fromDeg: 180, ms: 5, storms: { A1: { fromDeg: 180, ms: 5 } } } })
  await page.locator('body[data-drawn="past-20|SRV|loop"]').waitFor({ timeout: 15_000 })
  await expect(heading).toContainText('storm movement taken out: storm A1, from 180° at 11 mph')
  await app.close()
})

test('in the full view the storms can be shown as a table, sorted by any column, and a row opens its storm', async () => {
  const { app, page, errors } = await open()
  const details = { tvs: false, vil: 5, topKft: 30 }
  const storms = [
    storm('A1', -98.2, 34.6, 52, { details: { ...details, maxDbz: 52, vil: 45, hail: { chance: 80, severeChance: 30, maxInches: 1.25, under: false } } }),
    storm('B2', -97, 34.5, 60, { movement: { fromDeg: 270, knots: 25 }, details: { ...details, maxDbz: 60, topKft: 41.2, topAtLeast: true, hail: { chance: 60, severeChance: 10, maxInches: 0.5, under: true } } }),
    storm('C3', -96.5, 35.5, 48, { movement: null, details: { ...details, maxDbz: 48, hail: null } }),
  ]
  const status = { site: 'KTLX', storms, rotations: [spin('B2', -97, 34.5, 12, true)] }
  await sendStorms(app, status)
  const [panel, table, rows, caption] = [page.getByTestId('storms'), page.getByTestId('storm-table'), page.getByTestId('storm-row'), page.locator('[data-testid="storm-table"] caption')]
  const order = () => rows.evaluateAll((all) => all.map((r) => (r as HTMLElement).dataset['key']).join(' '))
  const cells = (id: string) => page.locator(`[data-testid="storm-row"][data-key="${id}"] td`).allInnerTexts()
  const sortBy = (column: string) => page.getByTestId(`sort-${column}`)
  const from = (s: Storm) => { const { azimuthDeg, rangeKm } = rangeAzimuth(KTLX, s); return [`${Math.round(azimuthDeg) % 360}°`, `${Math.round(rangeKm / KM_PER_MILE)} mi`] }

  // The list is the usual way. The table is one click away, and the panel grows to hold it.
  await page.getByTestId('storms-open').click()
  await expect(page.getByTestId('storms-as-list')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('storm-item')).toHaveCount(3)
  await expect(table).toHaveCount(0)
  const narrow = (await panel.boundingBox())!.width
  await page.getByTestId('storms-as-table').click()
  await expect(page.getByTestId('storms-as-table')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('storm-item')).toHaveCount(0)
  await expect(table.locator('th')).toHaveText(['ID', 'Bearing', 'Distance', 'Max dBZ', 'Top', 'VIL', 'Hail', 'Severe hail', 'Hail size', 'Moves from', 'Rotation'])
  expect((await panel.boundingBox())!.width).toBeGreaterThan(narrow + 200)
  // In the order of the list at first: the most dangerous first.
  await expect(caption).toHaveText('Most dangerous first, as in the list. Click a heading to sort by it.')
  expect(await order()).toBe('B2 A1 C3')
  expect(await cells('A1')).toEqual(['A1', ...from(storms[0]!), '52', '30,000 ft', '45', '80%', '30%', '1.25 in', '225° 46 mph', 'none'])
  // A hail size that is only a limit keeps its word, and what the radar does not give is not made up.
  expect(await cells('B2')).toEqual(['B2', ...from(storms[1]!), '60', '41,200+ ft', '5', '60%', '10%', 'under 0.50 in', '270° 29 mph', '12 TVS'])
  expect(await cells('C3')).toEqual(['C3', ...from(storms[2]!), '48', '30,000 ft', '5', 'no data', 'no data', 'no data', 'no data', 'none'])
  expect(await rows.first().evaluate((r) => (r as HTMLElement).style.getPropertyValue('--kind'))).toBe('var(--alarm)') // The tornado signature.

  // A click on a heading sorts by it, a second one turns the order round, a third one goes back.
  await sortBy('vil').click()
  expect(await order()).toBe('A1 B2 C3')
  await expect(table.locator('th').nth(5)).toHaveAttribute('aria-sort', 'descending')
  await expect(caption).toHaveText('Sorted by VIL, highest first.')
  await sortBy('vil').click()
  expect(await order()).toBe('B2 C3 A1')
  await expect(table.locator('th').nth(5)).toHaveAttribute('aria-sort', 'ascending')
  await sortBy('vil').click()
  expect(await order()).toBe('B2 A1 C3')
  await expect(table.locator('th[aria-sort="none"]')).toHaveCount(11)
  await sortBy('size').click()
  expect(await order()).toBe('A1 B2 C3') // 1.25 in, under 0.50 in, and no data last.
  await sortBy('size').click()
  expect(await order()).toBe('B2 A1 C3') // No data is last this way round too.
  // With the keyboard alone, and the heading keeps the keyboard.
  await sortBy('distance').focus()
  await page.keyboard.press('Enter')
  await expect(caption).toHaveText('Sorted by distance, nearest first.')
  await expect(sortBy('distance')).toBeFocused()
  const near = [...storms].sort((a, b) => rangeAzimuth(KTLX, a).rangeKm - rangeAzimuth(KTLX, b).rangeKm).map((s) => s.id).join(' ')
  expect(await order()).toBe(near)
  // A new report keeps the order that was asked for.
  await sendStorms(app, { ...status, storms: [...storms].reverse() })
  await page.waitForTimeout(200)
  expect(await order()).toBe(near)

  // A click on a row opens the storm and takes the map there, beside the panel.
  await page.locator('[data-testid="storm-row"][data-key="B2"] td').nth(4).click()
  await expect(page.getByTestId('storm').locator('h3')).toHaveText('Storm B2')
  expect((await panel.boundingBox())!.width).toBe(narrow)
  await page.waitForTimeout(1200)
  const marks = (await pixelsOf(app, page, TVS)).pixels
  expect(marks.length).toBeGreaterThan(100)
  const box = (await page.locator('#map').boundingBox())!
  const middle = [marks.reduce((sum, p) => sum + p[0], 0) / marks.length, marks.reduce((sum, p) => sum + p[1], 0) / marks.length]
  expect(Math.abs(middle[0]! - (box.width / 2 - 183))).toBeLessThan(25)
  expect(Math.abs(middle[1]! - box.height / 2)).toBeLessThan(25)
  // Back in the table, the order is still the one that was asked for. The storm's code opens it with the keyboard.
  await page.getByTestId('storms-back').click()
  expect(await order()).toBe(near)
  await page.locator('[data-testid="storm-open"][data-key="A1"]').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('storm').locator('h3')).toHaveText('Storm A1')
  await page.getByTestId('storms-back').click()

  // The simple view keeps its plain list. The full view has the table again afterwards.
  await setSimple(page, true)
  await expect(table).toHaveCount(0)
  await expect(page.getByTestId('storms-as-table')).toHaveCount(0)
  await expect(page.getByTestId('storm-item').locator('strong')).toHaveText(['Strong storm', 'Strong storm', 'Strong storm'])
  expect((await panel.boundingBox())!.width).toBe(narrow)
  await setSimple(page, false)
  await expect(rows).toHaveCount(3)
  // In the narrowest window the table stays inside it. What does not fit can be moved sideways within the panel.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(900, 600))
  await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThan(910)
  const small = (await panel.boundingBox())!
  expect(small.x).toBeGreaterThanOrEqual(0)
  expect(small.x + small.width).toBeLessThanOrEqual(900)
  expect(await panel.evaluate((p) => p.scrollWidth <= p.clientWidth)).toBe(true)
  // A notice still has room beside it, and is not covered.
  await sendStatus(app, { site: 'KTLX', problem: 'Radar feed cannot be reached. Trying again shortly.' })
  const notice = (await page.getByTestId('notice').boundingBox())!
  expect(notice.x).toBeGreaterThanOrEqual(0)
  expect(notice.x + notice.width).toBeLessThanOrEqual((await panel.boundingBox())!.x)
  expect(notice.width).toBeGreaterThan(150)
  // Moved sideways, the table stays there when it is sorted and when the radar reports again, or the column that was sorted by would be out of sight.
  // The panel is narrowed here, so that any font leaves something to move.
  await panel.evaluate((p) => { p.style.width = '360px' })
  const frame = page.locator('div.storm-table')
  const moved = () => frame.evaluate((f) => Math.round(f.scrollLeft))
  await frame.evaluate((f) => { f.scrollLeft = f.scrollWidth; f.dataset['old'] = 'sort' })
  const end = await moved()
  expect(end).toBeGreaterThan(100)
  await sortBy('rotation').click()
  await expect(caption).toHaveText('Sorted by rotation strength, strongest first.')
  await expect(page.locator('div.storm-table[data-old]')).toHaveCount(0) // It is a new table.
  expect(await moved()).toBe(end)
  await expect(sortBy('rotation')).toBeInViewport()
  await frame.evaluate((f) => { f.dataset['old'] = 'report' })
  await sendStorms(app, status)
  await expect(page.locator('div.storm-table[data-old]')).toHaveCount(0)
  expect(await moved()).toBe(end)
  await panel.evaluate((p) => { p.style.width = '' })
  // With no storms there is nothing to put in a table, and the panel says so in its usual words.
  await sendStorms(app, { site: 'KTLX', timeMs: null })
  await expect(table).toHaveCount(0)
  await expect(page.getByTestId('storm-note')).toHaveText('No storms are being tracked.')
  await sendStorms(app, status)
  await expect(rows).toHaveCount(3)
  // "None" is only said of a storm for which the radar gave no rotation. One that is switched off is not shown, as "Weaker rotation" is at the start.
  const rotationOf = (id: string) => page.locator(`[data-testid="storm-row"][data-key="${id}"] td`).last()
  await sendStorms(app, { ...status, rotations: [...status.rotations, spin('A1', -98.2, 34.6, 4)] })
  await expect(rotationOf('A1')).toHaveText('not shown')
  await expect(rotationOf('C3')).toHaveText('none')
  await page.getByTestId('part-weakRotation').check()
  await expect(rotationOf('A1')).toHaveText('4')
  await page.getByTestId('part-weakRotation').uncheck()
  // And while the radar's rotation has not arrived, nothing is known.
  await sendStorms(app, { ...status, rotations: [], rotationLoaded: false, problem: 'Rotation missing for the newest scan. Trying again.' })
  for (const id of ['A1', 'B2', 'C3']) await expect(rotationOf(id)).toHaveText('no data')
  await expect(rotationOf('A1')).toHaveClass('none')
  // Back to the list.
  await sendStorms(app, status)
  await expect(rotationOf('B2')).toHaveText('12 TVS')
  await page.getByTestId('storms-as-list').click()
  await expect(page.getByTestId('storm-item')).toHaveCount(3)
  await expect(table).toHaveCount(0)
  // Zoomed in on a storm, the base map can ask its server for letters that the map font does not have, as for Osage place names. That answer is the server's.
  expect(errors.filter((e) => !e.startsWith('Failed to load resource'))).toEqual([])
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

test('the table and a typed movement are in the units that were chosen, and a change of unit changes neither the order nor the movement', async () => {
  test.setTimeout(90_000)
  // Velocity from Hookline has 16-bit codes. 10 m/s away from the radar, everywhere.
  const { app, page, errors } = await open({ answers: { CLEAN: { code: 23_500, scale: 100, offset: 22_500 } } })
  // Speeds that would come out in another order as text: "9 mph" after "46 mph", and "121 mph" before both.
  const storms = [
    storm('A1', -98.2, 34.6, 52),
    storm('B2', -97, 34.5, 50, { movement: { fromDeg: 270, knots: 8 } }),
    storm('C3', -96.5, 35.5, 48, { movement: { fromDeg: 200, knots: 105 } }),
  ]
  await sendStorms(app, { site: 'KTLX', storms, rotations: [spin('A1', -98.2, 34.6, 7)] })
  const [rows, caption] = [page.getByTestId('storm-row'), page.locator('[data-testid="storm-table"] caption')]
  const order = () => rows.evaluateAll((all) => all.map((r) => (r as HTMLElement).dataset['key']).join(' '))
  /** Of each storm, in the order they were sent: the bearing, the distance and the movement, as the table says them. */
  const said = () => Promise.all(storms.map(async (s) => {
    const cells = await page.locator(`[data-testid="storm-row"][data-key="${s.id}"] td`).allInnerTexts()
    return [cells[1], cells[2], cells[9]]
  }))
  const from = storms.map((s) => rangeAzimuth(KTLX, s))
  /** What it should say: the same bearings always, and the distance over the ground as so many of a unit that is `km` long. */
  const expected = (km: number, unit: string, speeds: string[]) => from.map((f, i) => [`${Math.round(f.azimuthDeg) % 360}°`, `${Math.round(f.rangeKm / km)} ${unit}`, speeds[i]])
  const near = [...storms].sort((a, b) => rangeAzimuth(KTLX, a).rangeKm - rangeAzimuth(KTLX, b).rangeKm).map((s) => s.id).join(' ')

  await page.getByTestId('storms-open').click()
  await page.getByTestId('storms-as-table').click()
  expect(await said()).toEqual(expected(KM_PER_MILE, 'mi', ['225° 46 mph', '270° 9 mph', '200° 121 mph']))
  await expect(page.getByTestId('sort-movement')).toHaveAttribute('title', 'Where it comes from, as with wind, and its speed in miles per hour. Sorted by speed.')
  await page.getByTestId('sort-movement').click()
  await expect(caption).toHaveText('Sorted by speed, fastest first.')
  expect(await order()).toBe('C3 A1 B2')

  // Knots: the same storms in the same order, each with the knots that the radar gave.
  await setUnit(page, 'speed-kt')
  await expect(page.locator('[data-testid="storm-row"][data-key="A1"] td').nth(9)).toHaveText('225° 40 kt')
  expect(await said()).toEqual(expected(KM_PER_MILE, 'mi', ['225° 40 kt', '270° 8 kt', '200° 105 kt']))
  expect(await order()).toBe('C3 A1 B2')
  await expect(page.getByTestId('sort-movement')).toHaveAttribute('title', 'Where it comes from, as with wind, and its speed in knots. Sorted by speed.')
  await page.getByTestId('sort-movement').click()
  expect(await order()).toBe('B2 A1 C3')

  // Kilometers and nautical miles: the same places, and the nearest is still first.
  await page.getByTestId('sort-distance').click()
  expect(await order()).toBe(near)
  await setUnit(page, 'distance-km')
  await expect(page.getByTestId('sort-distance')).toHaveAttribute('title', 'From the radar, over the ground, in kilometers')
  expect(await said()).toEqual(expected(1, 'km', ['225° 40 kt', '270° 8 kt', '200° 105 kt']))
  expect(await order()).toBe(near)
  await setUnit(page, 'distance-nmi')
  await expect(page.getByTestId('sort-distance')).toHaveAttribute('title', 'From the radar, over the ground, in nautical miles')
  expect(await said()).toEqual(expected(KM_PER_NAUTICAL_MILE, 'nmi', ['225° 40 kt', '270° 8 kt', '200° 105 kt']))
  expect(await order()).toBe(near)
  await setUnit(page, 'speed-m/s')
  await expect(page.getByTestId('sort-movement')).toHaveAttribute('title', 'Where it comes from, as with wind, and its speed in meters per second. Sorted by speed.')
  expect(await said()).toEqual(expected(KM_PER_NAUTICAL_MILE, 'nmi', ['225° 20.6 m/s', '270° 4.1 m/s', '200° 54.0 m/s']))
  expect((await saved(app)).at(-1)).toMatchObject({ units: { speed: 'm/s', distance: 'nmi' } })

  // A typed movement is typed in the unit of speeds, which stands behind its box.
  await page.getByTestId('storms-as-list').click()
  await pick(page, 'SRV')
  await page.locator('body[data-drawn="made-KTLX|SRV|0"]').waitFor()
  const [heading, now, speed, unit, readout] = [page.getByTestId('heading-0'), page.getByTestId('movement-now'), page.getByTestId('movement-speed'), page.getByTestId('movement-unit'), page.getByTestId('readout')]
  const box = (await page.locator('#map').boundingBox())!
  /** Due north of the radar, where a movement from the south is all along the beam. */
  const north = async () => {
    await page.mouse.move(box.x + box.width / 2 - 200, box.y + box.height / 2 - 100)
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 100)
  }
  await expect(unit).toHaveText('m/s')
  await expect(speed).toHaveAttribute('aria-label', 'Speed in meters per second')
  await page.getByTestId('movement-from').fill('180')
  await speed.fill('20')
  await page.getByTestId('movement-use').click()
  await expect(heading).toContainText('storm movement taken out: typed by you, from 180° at 20.0 m/s')
  await expect(now).toHaveText('Storm-relative velocity takes out the movement you typed, from 180° at 20.0 m/s.')
  await north()
  await expect(readout).toContainText('10.0 m/s toward') // 10 m/s away, less 20.

  // Another unit: the box shows the same speed in it, and the picture is the one it was.
  await setUnit(page, 'speed-kt')
  await expect(unit).toHaveText('kt')
  await expect(speed).toHaveAttribute('aria-label', 'Speed in knots')
  await expect(speed).toHaveValue('38.9')
  await expect(heading).toContainText('typed by you, from 180° at 39 kt')
  await expect(now).toHaveText('Storm-relative velocity takes out the movement you typed, from 180° at 39 kt.')
  await north()
  await expect(readout).toContainText('19 kt toward (-10.0 m/s)')
  // Used again as it stands, it is still the 20 m/s that were typed.
  await page.getByTestId('movement-use').click()
  await expect(heading).toContainText('typed by you, from 180° at 39 kt')
  await north()
  await expect(readout).toContainText('(-10.0 m/s)')
  await setUnit(page, 'speed-m/s')
  await expect(speed).toHaveValue('20')
  await setUnit(page, 'speed-mph')
  await expect(speed).toHaveValue('44.7')
  await expect(heading).toContainText('typed by you, from 180° at 45 mph')

  // A speed that cannot be: the sentence names the limit in the unit on screen, and follows it.
  await speed.fill('500')
  await page.getByTestId('movement-use').click()
  await expect(page.getByTestId('movement-error')).toHaveText('Type its speed, from 0 to 230 miles per hour.')
  await expect(heading).toContainText('typed by you, from 180° at 45 mph')
  await setUnit(page, 'speed-kt')
  await expect(page.getByTestId('movement-error')).toHaveText('Type its speed, from 0 to 200 knots.')
  await expect(speed).toHaveValue('434.5')
  // What is typed now is knots.
  await speed.fill('40')
  await speed.press('Enter')
  await expect(page.getByTestId('movement-error')).toHaveCount(0)
  await expect(heading).toContainText('storm movement taken out: typed by you, from 180° at 40 kt')
  await north()
  await expect(readout).toContainText('(-10.6 m/s)') // 10 m/s away, less 40 knots.

  // The details of a storm have the unit too.
  await page.locator('[data-testid="storm-item"][data-key="A1"]').click()
  await expect(page.getByTestId('storm').locator('li')).toHaveText([
    'Moving from 225° at 40 kt', 'Strongest echo: 52 dBZ', 'Top: 30,000 ft', 'Water in the storm (VIL): 5 kg/m²', 'Hail: not expected',
    'Rotation: strength 7 of 25, up to 40 kt, base 5,000 ft',
  ])
  // Opening a storm zooms the map in on it. See the table's test for what the map server may answer then.
  expect(errors.filter((e) => !e.startsWith('Failed to load resource'))).toEqual([])
  await app.close()
})
