import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { colorOf, type Alert } from '../src/core/alerts'
import { BUILT_IN } from '../src/core/built-in-palettes'
import { colorAt, PALETTES } from '../src/core/colors'
import { scanAngles } from '../src/core/fixed-grid'
import { nativeTicks, shareOf, slotInfo } from '../src/core/palettes'
import { SATELLITE_PALETTES } from '../src/core/satellite-colors'
import { countOf, drawn, KTLX, openFake, pick, setPanes, setSimple, setUnit, type FakeFeed } from './fake'
import { freshProfile } from './launch'

const PINK = [255, 0, 255] as const
// Exact by definition: NIST Special Publication 811 (2008), appendix B.8. 1 mile = 1609.344 m, 1 nautical mile = 1852 m.
const M_PER_MILE = 1609.344
const M_PER_NAUTICAL_MILE = 1852
/** 50 dBZ everywhere: "Heavy rain or snow" in the simple view. */
const heavy = { code: 166 }
const HEAVY = colorAt(PALETTES.REF, 50)
const ready = { waitFor: 'made-KTLX|REF|0' }
const open = (more: Partial<FakeFeed> = {}, options: { waitFor?: string; profile?: string } = ready) =>
  openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: heavy }, ...more }, options)

/** A color well takes a color the way the system's picker hands it over. */
const paint = (page: Page, testid: string, hex: string) => page.getByTestId(testid).fill(hex)
const openColors = async (page: Page) => {
  await page.getByTestId('colors-open').click()
  await expect(page.getByTestId('colors')).toBeVisible()
}

/** The color that the legend of a map shows for a value, and whether anything is drawn there. */
async function legendAt(page: Page, slot: 'reflectivity' | 'velocity', value: number, pane = 0): Promise<number[]> {
  const share = shareOf(nativeTicks(slotInfo(slot)), value)
  return page.evaluate(({ pane, share }) => {
    const bar = document.querySelector<HTMLCanvasElement>(`[data-testid="pane-${pane}"] [data-testid="legend-bar"]`)!
    const x = Math.min(bar.width - 1, Math.max(0, Math.round(share * (bar.width - 1))))
    return [...bar.getContext('2d')!.getImageData(x, Math.floor(bar.height / 2), 1, 1).data]
  }, { pane, share })
}
const near = (got: readonly number[], want: readonly number[]) => want.every((v, i) => Math.abs(got[i]! - v) <= 6)

/** The most common color in a small square of the window, so that a road or a name in it does not matter. */
async function commonColor(app: ElectronApplication, page: Page, x: number, y: number): Promise<number[]> {
  const png = (await page.screenshot({ scale: 'css' })).toString('base64')
  return app.evaluate(({ nativeImage }, { png, x, y }) => {
    const b = nativeImage.createFromBuffer(Buffer.from(png, 'base64')).crop({ x: x - 20, y: y - 20, width: 40, height: 40 }).toBitmap()
    const seen = new Map<string, number>()
    for (let i = 0; i < b.length; i += 4) seen.set(`${b[i + 2]},${b[i + 1]},${b[i]}`, (seen.get(`${b[i + 2]},${b[i + 1]},${b[i]}`) ?? 0) + 1)
    return [...seen].sort((p, q) => q[1] - p[1])[0]![0].split(',').map(Number)
  }, { png, x, y })
}

/** Stands in for the file windows of the system, which a test cannot click. */
async function fakeFiles(app: ElectronApplication, opens: { name: string; text: string } | { error: string } | null) {
  await app.evaluate(({ ipcMain }, opens) => {
    const g = globalThis as unknown as { exported: { name: string; text: string }[]; opens: unknown }
    g.exported = []
    g.opens = opens
    for (const c of ['colors:open', 'colors:export']) ipcMain.removeHandler(c)
    ipcMain.handle('colors:open', () => g.opens)
    ipcMain.handle('colors:export', (_e, name: string, text: string) => { g.exported.push({ name, text }); return true })
  }, opens)
}
const exported = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as { exported: { name: string; text: string }[] }).exported)

test('heavy rain gets any color in the simple view, on the map and on the legend, and keeps it after a restart', async () => {
  const profile = await freshProfile()
  const first = await open({ view: { simple: true } }, { ...ready, profile })
  const { app, page } = first
  expect(await countOf(app, page, HEAVY)).toBeGreaterThan(100_000)
  await page.mouse.move(700, 300)
  await expect(page.getByTestId('readout')).toHaveText(/^Heavy rain or snow +\d+ mi from the radar$/)
  await openColors(page)
  // Plain names, the very ones of the reading, and nothing of the full editor.
  await expect(page.getByTestId('step-3')).toContainText('Heavy rain or snow')
  await expect(page.getByTestId('step-1')).toContainText('Light rain or snow')
  await expect(page.locator('[data-testid^="step-"]:not([data-testid^="step-color"])')).toHaveCount(6)
  await expect(page.getByTestId('colors')).not.toContainText(/Light rain(?! or snow)/)
  await expect(page.getByTestId('stop-value-0')).toHaveCount(0)
  await paint(page, 'step-color-3', '#ff00ff')
  await expect.poll(() => countOf(app, page, PINK)).toBeGreaterThan(100_000)
  expect(await countOf(app, page, HEAVY)).toBe(0)
  expect(near(await legendAt(page, 'reflectivity', 50), [...PINK, 255])).toBe(true)
  expect(near(await legendAt(page, 'reflectivity', 30), [...colorAt(PALETTES.REF, 30), 255])).toBe(true)
  // The data and the reading are what they were.
  await page.mouse.move(700, 300)
  await expect(page.getByTestId('readout')).toHaveText(/^Heavy rain or snow +\d+ mi from the radar$/)
  await expect(page.getByTestId('colors-changed')).toBeVisible()
  await page.waitForTimeout(600) // Colors are written a moment after the last change.
  expect(first.errors).toEqual([])
  await app.close()
  const kept = JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8')) as { colors: { slots: { reflectivity: { edited: { stops: unknown[] } } } } }
  expect(JSON.stringify(kept.colors.slots.reflectivity.edited.stops)).toContain('[45,"#ff00ff","#ff00ff"]')

  const second = await open({ view: { simple: true } }, { ...ready, profile })
  await expect.poll(() => countOf(second.app, second.page, PINK)).toBeGreaterThan(100_000)
  expect(near(await legendAt(second.page, 'reflectivity', 50), [...PINK, 255])).toBe(true)
  await openColors(second.page)
  await expect(second.page.getByTestId('step-color-3')).toHaveValue('#ff00ff')
  // And it is the same picture in the full view.
  await setSimple(second.page, false)
  expect(await countOf(second.app, second.page, PINK)).toBeGreaterThan(100_000)
  expect(second.errors).toEqual([])
  await second.app.close()
})

test('the full view moves, adds and deletes color points, steps the colors and sets the lowest value', async () => {
  const { app, page, errors } = await open()
  await openColors(page)
  const stops = PALETTES.REF.stops
  await expect(page.getByTestId(`stop-value-${stops.length - 1}`)).toHaveValue('80')
  await expect(page.getByTestId('stop-value-5')).toHaveValue('50')
  // The point at 50 dBZ is orange. Make it pink, by exact value.
  await paint(page, 'stop-color-5', '#ff00ff')
  await expect.poll(() => countOf(app, page, PINK)).toBeGreaterThan(100_000)
  // Move it to 60: the map at 50 is now between the points at 42 and 60, no longer pink.
  await page.getByTestId('stop-value-5').fill('60')
  await page.getByTestId('stop-value-5').press('Enter')
  await expect.poll(() => countOf(app, page, PINK)).toBe(0)
  await expect(page.getByTestId('stop-value-6')).toHaveValue('60')
  // A new point at exactly 50, then give it a color, then delete it.
  await page.getByTestId('stop-add-value').fill('50')
  await page.getByTestId('stop-add').click()
  await expect(page.getByTestId('stop-value-5')).toHaveValue('50')
  await expect(page.locator('[data-testid^="stop-value-"]')).toHaveCount(stops.length + 1)
  await paint(page, 'stop-color-5', '#ff00ff')
  await expect.poll(() => countOf(app, page, PINK)).toBeGreaterThan(100_000)
  await page.getByTestId('stop-delete-5').click()
  await expect.poll(() => countOf(app, page, PINK)).toBe(0)
  await expect(page.locator('[data-testid^="stop-value-"]')).toHaveCount(stops.length)
  // Undo brings the point back, and its color.
  await page.getByTestId('colors-undo').click()
  await expect.poll(() => countOf(app, page, PINK)).toBeGreaterThan(100_000)
  // Stepped: 50 dBZ takes the color of the point at or below it.
  await page.getByTestId('colors-reset-slot').click()
  await expect.poll(() => countOf(app, page, HEAVY)).toBeGreaterThan(100_000)
  await page.getByTestId('colors-stepped').check()
  await expect.poll(() => countOf(app, page, colorAt(PALETTES.REF, 50))).toBeGreaterThan(100_000)
  await page.getByTestId('stop-value-5').fill('51')
  await page.getByTestId('stop-value-5').press('Enter')
  await expect.poll(() => countOf(app, page, colorAt(PALETTES.REF, 42))).toBeGreaterThan(100_000)
  // The lowest value shown: above 50, nothing is drawn, and the reading stays.
  await page.getByTestId('colors-lowest').fill('55')
  await page.getByTestId('colors-lowest').press('Enter')
  await expect.poll(() => countOf(app, page, colorAt(PALETTES.REF, 42))).toBe(0)
  await page.mouse.move(700, 300)
  await expect(page.getByTestId('readout')).toContainText('50.0 dBZ')
  expect((await legendAt(page, 'reflectivity', 50))[3]).toBe(0)
  await page.getByTestId('colors-reset-all').click()
  await expect.poll(() => countOf(app, page, HEAVY)).toBeGreaterThan(100_000)
  expect(errors).toEqual([])
  await app.close()
})

test('built-in palettes can be picked, kept under a name, copied, renamed and deleted', async () => {
  const profile = await freshProfile()
  const { app, page, errors } = await open({}, { ...ready, profile })
  await openColors(page)
  const ids = BUILT_IN.reflectivity.map((b) => b.id)
  expect(ids).toEqual(expect.arrayContaining(['hookline', 'traditional', 'contrast', 'colorblind']))
  for (const { id, palette } of BUILT_IN.reflectivity) {
    await page.getByTestId(`palette-${id}`).click()
    await expect(page.getByTestId(`palette-${id}`)).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => countOf(app, page, colorAt(palette, 50)), id).toBeGreaterThan(100_000)
    expect(near(await legendAt(page, 'reflectivity', 50), [...colorAt(palette, 50), 255]), id).toBe(true)
  }
  await paint(page, 'stop-color-0', '#123456')
  await page.getByTestId('colors-name').fill('Storm days')
  await page.getByTestId('colors-save').click()
  await expect(page.getByTestId('palette-saved-1')).toContainText('Storm days')
  await expect(page.getByTestId('palette-saved-1')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('colors-copy').click()
  await expect(page.getByTestId('palette-saved-2')).toContainText('Storm days copy')
  await page.getByTestId('colors-name').fill('Second set')
  await page.getByTestId('colors-rename').click()
  await expect(page.getByTestId('palette-saved-2')).toContainText('Second set')
  await page.getByTestId('colors-delete').click()
  await expect(page.getByTestId('palette-saved-2')).toHaveCount(0)
  await expect(page.getByTestId('palette-hookline')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('palette-saved-1').click()
  await page.waitForTimeout(600)
  await app.close()
  const again = await open({}, { ...ready, profile })
  await openColors(again.page)
  await expect(again.page.getByTestId('palette-saved-1')).toContainText('Storm days')
  await expect(again.page.getByTestId('palette-saved-1')).toHaveAttribute('aria-pressed', 'true')
  await expect(again.page.getByTestId('stop-color-0')).toHaveValue('#123456')
  expect([...errors, ...again.errors]).toEqual([])
  await again.app.close()
})

test('velocity has green and red, a range-folded color of its own, and units to type in', async () => {
  // 20 m/s away, in Hookline's own velocity with codes of 16 bits. One gate in a hundred is range folded.
  const { app, page, errors } = await open({ view: { products: ['CLEAN'] }, answers: { CLEAN: { code: 24_500, scale: 100, offset: 22_500 }, VEL: { code: 1, scale: 2, offset: 129 } } }, { waitFor: 'made-KTLX|CLEAN|0' })
  await openColors(page)
  const greenRed = BUILT_IN.velocity.find((b) => b.id === 'greenred')!.palette
  await page.getByTestId('palette-greenred').click()
  const away = colorAt(greenRed, 20)
  expect(away[0]).toBeGreaterThan(away[1] + 40) // Red away.
  expect(colorAt(greenRed, -20)[1]).toBeGreaterThan(colorAt(greenRed, -20)[0] + 40) // Green toward.
  await expect.poll(() => countOf(app, page, away)).toBeGreaterThan(100_000)
  expect(near(await legendAt(page, 'velocity', 20), [...away, 255])).toBe(true)
  // The help named blue and orange. With other colors on the map it must not.
  await page.getByTestId('product-open').click()
  await expect(page.getByTestId('card-help')).toContainText('your own choice')
  await expect(page.getByTestId('card-help')).not.toContainText(/[Bb]lue|orange/)
  await page.keyboard.press('Escape')
  // Values are typed in the unit that is chosen. -60 m/s is -116.63 knots (1 knot is 1852 m an hour).
  await expect(page.getByTestId('stop-value-0')).toHaveValue(/^-134\.2/) // Miles per hour at first.
  await page.getByTestId('colors-unit').selectOption({ label: 'kt' })
  expect(Number(await page.getByTestId('stop-value-0').inputValue())).toBeCloseTo(-116.6307, 3)
  // The point at 20 m/s is the one the whole map has. Pink it, move it to 40 m/s by typing knots, and back.
  expect(Number(await page.getByTestId('stop-value-6').inputValue())).toBeCloseTo(38.8769, 3)
  await paint(page, 'stop-color-6', '#ff00ff')
  await expect.poll(() => countOf(app, page, PINK)).toBeGreaterThan(100_000)
  await page.getByTestId('stop-value-6').fill('58.3153')
  await page.getByTestId('stop-value-6').press('Enter')
  await expect.poll(() => countOf(app, page, PINK)).toBe(0)
  await page.getByTestId('stop-value-6').fill('38.8768898')
  await page.getByTestId('stop-value-6').press('Enter')
  await expect.poll(() => countOf(app, page, PINK)).toBeGreaterThan(100_000)
  // The lowest value shown, in knots too: 60 knots is above the 20 m/s on the map, 30 knots is below it.
  await page.getByTestId('colors-lowest').fill('60')
  await page.getByTestId('colors-lowest').press('Enter')
  await expect.poll(() => countOf(app, page, PINK)).toBe(0)
  await page.getByTestId('colors-lowest').fill('30')
  await page.getByTestId('colors-lowest').press('Enter')
  await expect.poll(() => countOf(app, page, PINK)).toBeGreaterThan(100_000)
  // The same palette colors raw velocity, and there the folded gates take the chosen color, on the map and beside the legend.
  await paint(page, 'colors-folded', '#00ffff')
  await pick(page, 'VEL')
  await drawn(page, 0, 'made-KTLX|VEL|0')
  await expect.poll(() => countOf(app, page, [0, 255, 255])).toBeGreaterThan(100_000)
  await expect(page.getByTestId('legend-folded').locator('i')).toHaveCSS('background-color', 'rgb(0, 255, 255)')
  await page.getByTestId('colors-folded-usual').click()
  await expect.poll(() => countOf(app, page, [0, 255, 255])).toBe(0)
  expect(errors).toEqual([])
  await app.close()
})

test('a .pal file comes out and goes back in with the same colors, and a bad one says what is wrong', async () => {
  const { app, page, errors } = await open()
  await fakeFiles(app, null)
  await openColors(page)
  await paint(page, 'stop-color-5', '#ff00ff')
  await expect.poll(() => countOf(app, page, PINK)).toBeGreaterThan(100_000)
  await page.getByTestId('colors-export').click()
  await expect.poll(async () => (await exported(app)).length).toBe(1)
  const [file] = await exported(app)
  expect(file!.name).toMatch(/\.pal$/)
  expect(file!.text).toMatch(/^Product: BR$/m)
  expect(file!.text).toMatch(/^Color: 50 255 0 255$/m)
  // Values between two points are blends, so only values that the pink point does not reach are compared with the first colors.
  // Back to the first colors, then the file again.
  await page.getByTestId('colors-reset-slot').click()
  await expect.poll(() => countOf(app, page, PINK)).toBe(0)
  await fakeFiles(app, { name: 'mine.pal', text: file!.text })
  await page.getByTestId('colors-import').click()
  await expect(page.getByTestId('colors-message')).toContainText('mine.pal')
  await expect.poll(() => countOf(app, page, PINK)).toBeGreaterThan(100_000)
  for (const v of [10, 30, 40, 50, 60, 75]) expect(near(await legendAt(page, 'reflectivity', v), [...(v === 50 ? PINK : colorAt(PALETTES.REF, v)), 255]), String(v)).toBe(true)
  // Knots, with the factor that the file itself gives.
  await fakeFiles(app, { name: 'wind.pal', text: 'Product: BV\nUnits: KTS\nScale: 1.9426\nColor: -100 0 0 255\nColor: 0 0 0 0\nColor: 100 255 0 0\n' })
  await page.getByTestId('colors-import').click()
  await expect(page.getByTestId('colors-message')).toContainText('velocity')
  await expect.poll(() => countOf(app, page, PINK)).toBeGreaterThan(100_000) // Nothing changed.
  for (const [text, says] of [['Product: BR\nColor: 10 0 0\n', 'Line 2'], ['not a color table at all', 'Line 1'], ['Product: BR\nUnits: DBZ\nColor: 10 300 0 0\nColor: 20 0 0 0\n', '300'], ['', '']] as const) {
    await fakeFiles(app, { name: 'bad.pal', text })
    await page.getByTestId('colors-import').click()
    await expect(page.getByTestId('colors-message')).toContainText(says)
    await expect(page.getByTestId('colors-message')).not.toHaveText('')
    expect(await countOf(app, page, PINK)).toBeGreaterThan(100_000)
  }
  await fakeFiles(app, { error: 'That file could not be read.' })
  await page.getByTestId('colors-import').click()
  await expect(page.getByTestId('colors-message')).toHaveText('That file could not be read.')
  expect(errors).toEqual([])
  await app.close()
})

test('the radar picture can be made see-through, and the reading stays', async () => {
  const { app, page } = await open()
  await openColors(page)
  await page.waitForLoadState('networkidle')
  expect(await countOf(app, page, HEAVY)).toBeGreaterThan(100_000)
  const [x, y] = [420, 250]
  const solid = await commonColor(app, page, x, y)
  expect(near(solid, HEAVY)).toBe(true)
  // The map without any radar: nothing is drawn under a lowest value of 55 dBZ.
  await page.getByTestId('colors-lowest').fill('55')
  await page.getByTestId('colors-lowest').press('Enter')
  await expect.poll(() => countOf(app, page, HEAVY)).toBe(0)
  const bare = await commonColor(app, page, x, y)
  await page.getByTestId('colors-undo').click()
  await expect.poll(() => countOf(app, page, HEAVY)).toBeGreaterThan(100_000)
  // At 50% every channel lies halfway between the two. Twice as see-through, or not at all, would fail here.
  await page.getByTestId('colors-opacity').fill('50')
  await expect.poll(() => countOf(app, page, HEAVY)).toBe(0)
  const half = await commonColor(app, page, x, y)
  for (const i of [0, 1, 2]) expect(Math.abs(half[i]! - (solid[i]! + bare[i]!) / 2), `channel ${i}: ${half} between ${solid} and ${bare}`).toBeLessThanOrEqual(4)
  await page.mouse.move(500, 300)
  await expect(page.getByTestId('readout')).toContainText('50.0 dBZ')
  await page.getByTestId('colors-undo').click()
  await expect.poll(() => countOf(app, page, HEAVY)).toBeGreaterThan(100_000)
  await page.getByTestId('colors-redo').click()
  await expect.poll(() => countOf(app, page, HEAVY)).toBe(0)
  await app.close()
})

test('warning outlines take new colors on the map and in the list, with a hint when one is hard to see', async () => {
  const box = (x: number, y: number, s: number): [number, number][] => [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]]
  const alert: Alert = {
    id: 'id-severe', event: 'event-severe', replaces: [], kind: 'severe', title: 'Severe Thunderstorm Warning', area: 'Some County, OK', facts: [], text: 'Text.', instruction: '',
    sender: 'NWS Norman OK', sentMs: Date.now() - 60_000, endsMs: Date.now() + 25 * 60_000, rings: [box(-97, 35.5, 0.6)],
  }
  const { app, page, errors } = await open({ alerts: [alert] })
  const usual = colorOf('severe').match(/\w\w/g)!.map((h) => parseInt(h, 16))
  await expect.poll(() => countOf(app, page, usual)).toBeGreaterThan(200)
  await openColors(page)
  await page.getByTestId('colors-tab-warnings').click()
  await expect(page.getByTestId('warning-clash-severe')).toHaveCount(0)
  await paint(page, 'warning-color-severe', '#00ffff')
  await expect.poll(() => countOf(app, page, [0, 255, 255])).toBeGreaterThan(200)
  expect(await countOf(app, page, usual)).toBeLessThan(60)
  await expect(page.getByTestId('warnings-set-hookline')).toHaveAttribute('aria-pressed', 'false')
  // The very color of 50 dBZ, which is all over this map: allowed, with a hint.
  const same = `#${HEAVY.map((v) => v.toString(16).padStart(2, '0')).join('')}`
  await paint(page, 'warning-color-severe', same)
  await expect(page.getByTestId('warning-clash-severe')).toContainText('dBZ')
  await expect(page.getByTestId('warning-color-severe')).toHaveValue(same)
  await page.getByTestId('warning-usual-severe').click()
  await expect.poll(() => countOf(app, page, usual)).toBeGreaterThan(200)
  await expect(page.getByTestId('warnings-set-hookline')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('warnings-set-traditional')).toHaveAttribute('aria-pressed', 'false')
  // Another set at once: its yellow is not the yellow the outlines start with.
  await page.getByTestId('warnings-set-traditional').click()
  await expect.poll(() => countOf(app, page, [255, 212, 41])).toBeGreaterThan(200)
  expect(await countOf(app, page, usual)).toBeLessThan(60)
  await expect(page.getByTestId('warnings-set-traditional')).toHaveAttribute('aria-pressed', 'true')
  // The list of warnings shows the same color.
  await page.getByTestId('alerts-open').click()
  await expect(page.getByTestId('alert-item')).toHaveCSS('border-left-color', 'rgb(255, 212, 41)')
  expect(errors).toEqual([])
  await app.close()
})

test('satellite pictures take other colors too', async () => {
  const view = { lonDeg: -75, heightM: 35786023, equatorM: 6378137, poleM: 6356752.31414, sweep: 'x' as const }
  const middle = scanAngles(view, KTLX)!
  const step = 0.000056
  const image = { band: 'IR' as const, satellite: 'GOES-19', view, dx: step, dy: -step, cols: 1000, rows: 1000, x0: middle.x - 500 * step, y0: middle.y + 500 * step, scale: 10, offset: 1000, code: 500 }
  const { app, page, errors } = await open({ scans: { KTLX: { code: 0 } }, sky: { image, flashes: [] }, view: { satellite: 'IR' } })
  const cold = colorAt(SATELLITE_PALETTES.IR, -50)
  await expect.poll(() => countOf(app, page, cold)).toBeGreaterThan(100_000)
  await openColors(page)
  await page.getByTestId('colors-tab-satellite').click()
  await expect(page.getByTestId('colors-band-IR')).toHaveAttribute('aria-pressed', 'true')
  const gray = BUILT_IN['sat-IR'].find((b) => b.id === 'gray')!.palette
  await page.getByTestId('palette-gray').click()
  await expect.poll(() => countOf(app, page, colorAt(gray, -50))).toBeGreaterThan(100_000)
  await page.mouse.move(300, 300)
  await expect(page.getByTestId('readout')).toContainText('-50 °C')
  // The Layers menu shows the same colors, and no longer describes the ones Hookline starts with.
  await page.getByTestId('colors-close').click()
  await page.getByTestId('layers-open').click()
  await expect(page.getByTestId('satellite-help')).toContainText('your own choice')
  await expect(page.getByTestId('satellite-help')).toContainText('Picture: NOAA GOES')
  await expect(page.getByTestId('satellite-help')).not.toContainText(/purple|Hookline's own/)
  const share = shareOf(nativeTicks(slotInfo('sat-IR')), -50)
  // The bar draws itself once the menu has its size.
  await expect.poll(async () => near(await page.getByTestId('satellite-bar').evaluate((bar: HTMLCanvasElement, share) =>
    [...bar.getContext('2d')!.getImageData(Math.round(share * (bar.width - 1)), Math.floor(bar.height / 2), 1, 1).data], share), [...colorAt(gray, -50), 255])).toBe(true)
  await page.keyboard.press('Escape')
  expect(errors).toEqual([])
  await app.close()
})

test('colors follow the map that is chosen, with two, four and eight maps, in both views', async () => {
  const { app, page, errors } = await open({ view: { panes: 4, products: ['REF', 'CLEAN', 'CREF', 'ZDR', 'SRV', 'ROTATION', 'MESHMAX', 'CLASS'] }, answers: { CLEAN: { code: 24_500, scale: 100, offset: 22_500 }, ZDR: { code: 160, scale: 16, offset: 128 } } })
  await drawn(page, 2, 'made-KTLX|CREF|0')
  await openColors(page)
  // Reflectivity and composite reflectivity share their colors, and the panel says so.
  await expect(page.getByTestId('colors')).toContainText('Composite reflectivity')
  await paint(page, 'stop-color-5', '#ff00ff')
  await expect.poll(() => countOf(app, page, PINK, 0)).toBeGreaterThan(10_000)
  expect(await countOf(app, page, PINK, 2)).toBeGreaterThan(10_000)
  expect(await countOf(app, page, PINK, 1)).toBe(0)
  expect(near(await legendAt(page, 'reflectivity', 50, 2), [...PINK, 255])).toBe(true)
  // Another map, another product: the panel follows.
  await page.getByTestId('heading-1').click()
  await expect(page.getByTestId('colors')).toContainText('Velocity')
  await expect(page.getByTestId('palette-greenred')).toBeVisible()
  for (const count of [8, 2]) {
    await setPanes(page, count)
    await expect.poll(() => countOf(app, page, PINK, 0)).toBeGreaterThan(5000)
  }
  await setSimple(page, true)
  await expect(page.getByTestId('step-3')).toBeVisible()
  await expect.poll(() => countOf(app, page, PINK, 0)).toBeGreaterThan(5000)
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('colors')).toBeHidden()
  await expect(page.getByTestId('colors-open')).toBeFocused()
  expect(errors).toEqual([])
  await app.close()
})

test('what is falling: each kind takes a color in both views', async () => {
  const lit = { rows: Array.from({ length: 180 }, (_, i) => i), gates: Array.from({ length: 900 }, (_, i) => i) }
  const { app, page, errors } = await open({ view: { simple: true, products: ['CLASS'] }, answers: { CLASS: { code: 60, scale: 10, offset: 0, lit } } }, { waitFor: 'made-KTLX|CLASS|0' })
  await openColors(page)
  await expect(page.getByTestId('kind-6')).toContainText('Rain')
  await paint(page, 'kind-color-6', '#ff00ff')
  await expect.poll(() => countOf(app, page, PINK)).toBeGreaterThan(50_000)
  await expect(page.getByTestId('legend-kinds').locator('li i')).toHaveCSS('background-color', 'rgb(255, 0, 255)')
  await setSimple(page, false)
  await expect(page.getByTestId('kind-color-6')).toHaveValue('#ff00ff')
  expect(errors).toEqual([])
  await app.close()
})

test('a color changed right before the window closes is kept', async () => {
  const profile = await freshProfile()
  const first = await open({}, { ...ready, profile })
  await openColors(first.page)
  await paint(first.page, 'stop-color-5', '#ff00ff')
  await expect.poll(() => countOf(first.app, first.page, PINK)).toBeGreaterThan(100_000)
  await paint(first.page, 'stop-color-5', '#00ffff')
  await first.app.close() // At once: the colors are still on their way to the disk.
  const second = await open({}, { ...ready, profile })
  await expect.poll(() => countOf(second.app, second.page, [0, 255, 255])).toBeGreaterThan(100_000)
  expect(second.errors).toEqual([])
  await second.app.close()
})

test('the full view colors by name as well, and the simple view never shows the points', async () => {
  const { app, page, errors } = await open()
  await openColors(page)
  await expect(page.getByTestId('step-3')).toContainText('Heavy rain or snow')
  await expect(page.getByTestId('stop-value-0')).toBeVisible()
  await paint(page, 'step-color-3', '#ff00ff')
  await expect.poll(() => countOf(app, page, PINK)).toBeGreaterThan(100_000)
  // The points show what the name did: a flat stretch from 45 dBZ.
  expect(await page.locator('[data-testid^="stop-value-"]').evaluateAll((all) => all.map((e) => (e as HTMLInputElement).value))).toContain('45')
  await setSimple(page, true)
  await expect(page.getByTestId('step-color-3')).toHaveValue('#ff00ff')
  await expect(page.getByTestId('stop-value-0')).toHaveCount(0)
  await expect(page.getByTestId('colors-stepped')).toHaveCount(0)
  expect(errors).toEqual([])
  await app.close()
})

test('the full view names the colors of wind in the unit of speeds, and the simple view in miles per hour', async () => {
  // 20 m/s away from the radar, everywhere: 45 mph, 39 knots.
  const { app, page, errors } = await open({ view: { products: ['CLEAN'] }, answers: { CLEAN: { code: 24_500, scale: 100, offset: 22_500 } } }, { waitFor: 'made-KTLX|CLEAN|0' })
  await openColors(page)
  const rows = page.locator('[data-testid^="step-"]:not([data-testid^="step-color"])')
  const sides = (slow: string, mid: string, fast: string) => [
    `${fast} toward the radar`, `${mid} toward the radar`, `${slow} toward the radar`, `${slow} away from the radar`, `${mid} away from the radar`, `${fast} away from the radar`,
  ]
  const inMph = sides('Up to 30 mph', '30 to 60 mph', 'Over 60 mph')
  await expect(rows).toHaveText(inMph)
  // Knots: the rows are named like the color bar on the map and the points below them. Their limits are still 30 and 60 mph.
  await setUnit(page, 'speed-kt')
  await expect(page.getByTestId('legend-unit')).toHaveText('kt')
  await expect(rows).toHaveText(sides('Up to 26 kt', '26 to 52 kt', 'Over 52 kt'))
  await expect(page.getByTestId('colors-unit').locator('option:checked')).toHaveText('kt')
  // The wind on the map, 39 knots away, takes the color of its row.
  await paint(page, 'step-color-4', '#ff00ff')
  await expect.poll(() => countOf(app, page, PINK)).toBeGreaterThan(100_000)
  await setUnit(page, 'speed-m/s')
  await expect(rows).toHaveText(sides('Up to 13.4 m/s', '13.4 to 26.8 m/s', 'Over 26.8 m/s'))
  await expect(page.getByTestId('step-color-4')).toHaveValue('#ff00ff')
  await expect(page.getByTestId('step-color-3')).not.toHaveValue('#ff00ff')
  // Spectrum width has the stretches between the values of its color bar.
  await pick(page, 'SW')
  await drawn(page, 0, 'made-KTLX|SW|0')
  await expect(rows).toHaveText(['0 to 5 m/s', '5 to 10 m/s', '10 to 15 m/s', '15 to 20 m/s', '20 to 25 m/s', '25 to 30 m/s'])
  await expect(page.getByTestId('legend-labels').locator('span')).toHaveText(['0', '5', '10', '15', '20', '25', '30+'])
  await setUnit(page, 'speed-kt')
  await expect(rows).toHaveText(['0 to 10 kt', '10 to 20 kt', '20 to 30 kt', '30 to 40 kt', '40 to 50 kt', '50 to 60 kt'])
  await setUnit(page, 'speed-mph')
  await expect(rows).toHaveText(['0 to 10 mph', '10 to 20 mph', '20 to 30 mph', '30 to 40 mph', '40 to 50 mph', '50 to 60 mph'])
  // The simple view has miles per hour whatever was chosen, and the same colors.
  await setUnit(page, 'speed-kt')
  await pick(page, 'CLEAN')
  await drawn(page, 0, 'made-KTLX|CLEAN|0')
  await expect(rows).toHaveText(sides('Up to 26 kt', '26 to 52 kt', 'Over 52 kt'))
  await setSimple(page, true)
  await expect(page.getByTestId('colors-slot')).toHaveText('Wind')
  await expect(rows).toHaveText(inMph)
  await expect(page.getByTestId('step-color-4')).toHaveValue('#ff00ff')
  expect(errors).toEqual([])
  await app.close()
})

test('a value typed for a new point keeps its meaning when the unit changes before the point is added', async () => {
  const { app, page, errors } = await open({ view: { products: ['CLEAN'] }, answers: { CLEAN: { code: 24_500, scale: 100, offset: 22_500 } } }, { waitFor: 'made-KTLX|CLEAN|0' })
  await openColors(page)
  const [box, add] = [page.getByTestId('stop-add-value'), page.getByTestId('stop-add')]
  const values = () => page.locator('[data-testid^="stop-value-"]').evaluateAll((all) => all.map((e) => (e as HTMLInputElement).value))
  const count = PALETTES.CLEAN.stops.length
  // 50 miles per hour is typed. In knots that is 43.4488, and the box says so beside its new unit.
  await box.fill('50')
  await setUnit(page, 'speed-kt')
  await expect(box).toHaveValue(String(Number(((50 * M_PER_MILE) / M_PER_NAUTICAL_MILE).toFixed(4))))
  await expect(box).toHaveValue('43.4488')
  // Back in the unit it was typed in, it is what was typed, with nothing lost on the way.
  await setUnit(page, 'speed-mph')
  await expect(box).toHaveValue('50')
  await setUnit(page, 'speed-m/s')
  await expect(box).toHaveValue('22.352')
  await setUnit(page, 'speed-kt')
  await add.click()
  await expect(page.locator('[data-testid^="stop-value-"]')).toHaveCount(count + 1)
  // The point is at 50 mph, which is 22.352 m/s, and not at 50 knots, which is 25.72 m/s.
  await expect(box).toHaveValue('')
  await expect(page.locator('[data-testid^="stop-value-"]:focus')).toHaveValue('43.4488')
  await setUnit(page, 'speed-m/s')
  expect(await values()).toContain('22.352')
  expect((await values()).filter((v) => Number(v) > 22 && Number(v) < 39)).toEqual(['22.352', '25'])
  // The same with the unit that the panel itself offers: 12 m/s, then "Values in" knots.
  await box.fill('12')
  await page.getByTestId('colors-unit').selectOption({ label: 'kt' })
  await expect(box).toHaveValue(String(Number(((12 * 3600) / M_PER_NAUTICAL_MILE).toFixed(4))))
  await add.click()
  await page.getByTestId('colors-unit').selectOption({ label: 'm/s' })
  expect((await values()).filter((v) => Number(v) > 10 && Number(v) < 25)).toEqual(['12', '22.352'])
  // A value that is typed over after the change is taken in the unit that is there now.
  await box.fill('5')
  await page.getByTestId('colors-unit').selectOption({ label: 'km/h' })
  await expect(box).toHaveValue('18')
  await box.fill('7.2')
  await add.click()
  await page.getByTestId('colors-unit').selectOption({ label: 'm/s' })
  expect((await values()).filter((v) => Number(v) > 0 && Number(v) < 10)).toEqual(['2'])
  expect(errors).toEqual([])
  await app.close()
})

test('the hint about an outline that is hard to see speaks of every map on screen', async () => {
  const { app, page, errors } = await open({ view: { panes: 2, products: ['REF', 'CLEAN'] }, answers: { CLEAN: { code: 24_500, scale: 100, offset: 22_500 } } })
  await drawn(page, 1, 'made-KTLX|CLEAN|0')
  await page.getByTestId('heading-1').click()
  await openColors(page)
  await page.getByTestId('colors-tab-warnings').click()
  await expect(page.getByTestId('warning-clash-severe')).toHaveCount(0)
  // The very color of 50 dBZ, which is all over the map beside the chosen one. The wind colors have an orange like it too.
  await paint(page, 'warning-color-severe', `#${HEAVY.map((v) => v.toString(16).padStart(2, '0')).join('')}`)
  await expect(page.getByTestId('warning-clash-severe')).toHaveText(/^Hard to see over .* mph on this map\. Hard to see on the map of Reflectivity too\.$/)
  // It speaks in the unit of speeds that the full view has, and the points of wind are typed in that unit until another is picked for them.
  await setUnit(page, 'speed-kt')
  await expect(page.getByTestId('warning-clash-severe')).toHaveText(/^Hard to see over .* kt on this map\. Hard to see on the map of Reflectivity too\.$/)
  await page.getByTestId('colors-tab-radar').click()
  await expect(page.getByTestId('colors-unit').locator('option:checked')).toHaveText('kt')
  await setUnit(page, 'speed-mph')
  await expect(page.getByTestId('colors-unit').locator('option:checked')).toHaveText('mph')
  await page.getByTestId('colors-tab-warnings').click()
  await expect(page.getByTestId('warning-clash-severe')).toHaveText(/^Hard to see over .* mph on this map\. Hard to see on the map of Reflectivity too\.$/)
  await page.getByTestId('heading-0').click()
  await expect(page.getByTestId('warning-clash-severe')).toHaveText(/^Hard to see over .* dBZ on this map\. Hard to see on the map of Velocity too\.$/)
  // A color that only the other map has: pure magenta is far from every wind color and is Hookline's heaviest echo.
  await page.getByTestId('heading-1').click()
  await paint(page, 'warning-color-severe', '#b82f7c')
  await expect(page.getByTestId('warning-clash-severe')).toHaveText('Hard to see on the map of Reflectivity.')
  expect(errors).toEqual([])
  await app.close()
})
