import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { KTLX, openFake, setSimple, tiltTo, type FakeFeed } from './fake'
import { freshProfile } from './launch'
import { FIRST_KEPT } from '../src/shared/kept'

/** 50 dBZ everywhere, at two tilts: 0.5 and 1.5 degrees. */
const feed: FakeFeed = { sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 166 } }, view: { simple: false } }

/** Where the window is, and whether it can be seen. The window of a test never can. */
const windowOf = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0]!
    return { ...win.getBounds(), seen: win.isVisible() }
  })

/** How far from the radar, and which way, the ground is at a place of the window. This tells where the map is. */
async function groundAt(page: Page, x: number, y: number): Promise<{ miles: number; degrees: number }> {
  await page.mouse.move(x, y)
  await expect(page.getByTestId('readout')).toContainText(' mi at ')
  const [, miles, degrees] = /([\d.]+) mi at (\d+)°/.exec(await page.getByTestId('readout').innerText())!
  return { miles: Number(miles), degrees: Number(degrees) }
}

test('what was set is there again after the app was closed at once and opened again', async () => {
  const profile = await freshProfile()
  const first = await openFake(feed, { waitFor: 'made-KTLX|REF|0', profile })
  const { app, page } = first
  // As on a first start.
  await expect(page.getByTestId('loop-length')).toHaveValue('10')
  await expect(page.getByTestId('loop-speed')).toHaveValue('6')
  await expect(page.getByTestId('loop-hold')).toHaveValue('0.5')
  await expect(page.getByTestId('loop-pace')).toBeHidden()
  expect(await windowOf(app)).toMatchObject({ width: 1440, height: 900, seen: false })

  // The window, smaller and near a corner of the main screen. Still wide enough for all three menus of the loop.
  await app.evaluate(({ BrowserWindow, screen }) => {
    const { x, y } = screen.getPrimaryDisplay().workArea
    BrowserWindow.getAllWindows()[0]!.setBounds({ x: x + 40, y: y + 32, width: 1120, height: 640 })
  })
  const placed = await windowOf(app)
  expect(placed).toMatchObject({ width: 1120, height: 640, seen: false })
  await page.waitForTimeout(300)

  // The map, nearer and to one side of the radar.
  const box = (await page.locator('#map').boundingBox())!
  const [a, b] = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }, { x: box.x + 150, y: box.y + 120 }]
  // The radar is in the middle. Its first beam begins 2 km out.
  expect((await groundAt(page, a.x + 8, a.y)).miles).toBeLessThan(5)
  await page.mouse.move(a.x, a.y)
  await page.mouse.wheel(0, -300)
  await page.waitForTimeout(900)
  await page.mouse.down()
  await page.mouse.move(a.x + 140, a.y - 60, { steps: 10 })
  await page.waitForTimeout(300) // Let go of a still map, so that it does not glide on.
  await page.mouse.up()
  const moved = [await groundAt(page, a.x, a.y), await groundAt(page, b.x, b.y)]
  expect(moved[0]!.miles).toBeGreaterThan(15)

  await page.getByTestId('loop-length').selectOption('40')
  // The full view: a speed in frames per second with its number on screen, and a hold of its own in seconds.
  await page.getByTestId('loop-speed').selectOption('17')
  await expect(page.getByTestId('loop-speed').locator('option:checked')).toHaveText('17 fps')
  await page.getByTestId('loop-hold').selectOption('2.5')
  await expect(page.getByTestId('loop-hold').locator('option:checked')).toHaveText('hold 2.5 s')
  await page.getByTestId('alerts-open').click()
  await page.getByTestId('kind-flood').check()
  await page.getByTestId('kind-severe').uncheck()
  await page.getByTestId('storms-open').click()
  await page.getByTestId('part-weak').check()
  await page.getByTestId('part-hail').uncheck()
  await tiltTo(page, 1)
  expect(first.errors).toEqual([])
  await app.close() // At once: the last changes are still on their way to the disk.

  const settings = JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8')) as { kept: { map: { zoom: number } }; window: object }
  expect(settings.kept).toMatchObject({
    loopScans: 40, loopPerSecond: 17, loopHoldS: 2.5, hiddenKinds: ['severe'], stormParts: ['tracks', 'weak', 'rotation'], tilt: { elevationDeg: 1.5, far: false }, map: { site: 'KTLX' },
  })
  expect(settings.kept.map.zoom).toBeGreaterThan(7.2) // It starts at 7.
  const { seen: _hidden, ...bounds } = placed
  expect(settings.window).toEqual({ ...bounds, maximized: false })

  // The picture of the higher tilt is the first one that is asked for.
  const second = await openFake(feed, { waitFor: 'made-KTLX|REF|1', profile })
  const again = second.page
  expect(await windowOf(second.app)).toEqual(placed)
  for (const [i, at] of [a, b].entries()) {
    const now = await groundAt(again, at.x, at.y)
    expect(Math.abs(now.miles - moved[i]!.miles), `miles at place ${i}`).toBeLessThan(0.3)
    expect(Math.abs(now.degrees - moved[i]!.degrees), `direction at place ${i}`).toBeLessThanOrEqual(1)
  }
  await expect(again.getByTestId('tilt-open')).toHaveText('Tilt 1.5°')
  await expect(again.getByTestId('loop-length')).toHaveValue('40')
  await expect(again.getByTestId('loop-speed')).toHaveValue('17')
  await expect(again.getByTestId('loop-hold')).toHaveValue('2.5')
  await again.getByTestId('alerts-open').click()
  await expect(again.getByTestId('kind-flood')).toBeChecked()
  await expect(again.getByTestId('kind-severe')).not.toBeChecked()
  await expect(again.getByTestId('kind-tornado')).toBeChecked()
  await again.getByTestId('storms-open').click()
  await expect(again.getByTestId('part-weak')).toBeChecked()
  await expect(again.getByTestId('part-hail')).not.toBeChecked()
  await expect(again.getByTestId('part-tracks')).toBeChecked()
  // The simple view keeps three speeds by name. It shows the nearest one, and choosing one sets the number.
  await again.keyboard.press('Escape')
  await setSimple(again, true)
  for (const full of ['loop-length', 'loop-speed', 'loop-hold']) await expect(again.getByTestId(full)).toBeHidden()
  await expect(again.getByTestId('loop-pace').locator('option:not([hidden])')).toHaveText(['Slow', 'Normal', 'Fast'])
  await expect(again.getByTestId('loop-pace').locator('option:checked')).toHaveText('Fast')
  // 17 a second reads "Fast", and picking Fast sets the speed of Fast. With its letter, as in any menu: that only counts when the name is not the chosen option already.
  await again.getByTestId('loop-pace').focus()
  await again.keyboard.press('f')
  await expect(again.getByTestId('loop-speed')).toHaveValue('12')
  await expect(again.getByTestId('loop-pace').locator('option:checked')).toHaveText('Fast')
  // The letter again changes nothing: nothing else in the menu begins with it, in sight or not. A second apart, so that the menu does not read "ff".
  await again.waitForTimeout(1200)
  await again.keyboard.press('f')
  await again.waitForTimeout(300)
  await expect(again.getByTestId('loop-speed')).toHaveValue('12')
  await expect(again.getByTestId('loop-pace').locator('option')).toHaveText(['Slow', 'Normal', 'Fast'])
  await again.getByTestId('loop-pace').selectOption({ label: 'Slow' })
  await setSimple(again, false)
  await expect(again.getByTestId('loop-speed').locator('option:checked')).toHaveText('3 fps')
  await expect(again.getByTestId('loop-hold')).toHaveValue('2.5')
  expect(second.errors).toEqual([])
  await second.app.close()
  expect((JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8')) as { kept: object }).kept).toMatchObject({ loopPerSecond: 3, loopHoldS: 2.5 })

  // A window that would open off every screen, as after a monitor was taken away, opens at the usual place.
  const path = join(profile, 'settings.json')
  const saved = JSON.parse(await readFile(path, 'utf8')) as { window: { x: number } }
  await writeFile(path, JSON.stringify({ ...saved, window: { ...saved.window, x: 50_000 } }))
  const third = await openFake(feed, { waitFor: 'made-KTLX|REF|1', profile })
  const usual = await windowOf(third.app)
  expect(usual).toMatchObject({ width: 1440, height: 900, seen: false })
  expect(usual.x).toBeLessThan(10_000)
  await third.app.close()
})

test('a loop menu that the mouse was used on gives the keyboard back, so that no key picks a speed by accident', async () => {
  const profile = await freshProfile()
  const { app, page, errors } = await openFake({ ...feed, view: { simple: true } }, { waitFor: 'made-KTLX|REF|0', profile })
  const [pace, speed, length] = [page.getByTestId('loop-pace'), page.getByTestId('loop-speed'), page.getByTestId('loop-length')]
  const keptSpeed = async () => (JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8')) as { kept?: { loopPerSecond?: number } }).kept?.loopPerSecond

  // The simple view. A real click opens the menu and gives it the focus. Then something is chosen in it.
  await pace.click()
  await expect(pace).toBeFocused()
  await pace.selectOption({ label: 'Fast' })
  // S opens the storms and does not pick "Slow". N is for the newest scan and does not pick "Normal".
  await page.keyboard.press('s')
  await expect(page.getByTestId('storms')).toBeVisible()
  await page.keyboard.press('n')
  await expect(pace.locator('option:checked')).toHaveText('Fast')
  // Opened and closed again with nothing chosen: the menu still has the focus, until a key for the page comes.
  await pace.click()
  await page.keyboard.press('Escape')
  await expect(pace).toBeFocused()
  await page.keyboard.press('s')
  await expect(page.getByTestId('storms')).toBeHidden()
  await expect(pace).not.toBeFocused()
  await expect(pace.locator('option:checked')).toHaveText('Fast')
  // A key that types nothing by itself comes first, as with a switch to another program and back. The menu is still one that the mouse was used on.
  for (const [i, alone] of ['Control', 'Alt', 'Meta', 'Shift'].entries()) {
    await pace.click()
    await page.keyboard.press('Escape')
    await expect(pace).toBeFocused()
    await page.keyboard.press(alone)
    await expect(pace).toBeFocused()
    await page.keyboard.press('s')
    await expect(page.getByTestId('storms'), alone).toBeVisible({ visible: i % 2 === 0 })
    await expect(pace, alone).not.toBeFocused()
    await expect(pace.locator('option:checked'), alone).toHaveText('Fast')
  }
  expect(await keptSpeed()).toBe(12)

  // The full view, where the speeds begin with the digits that choose a product.
  await setSimple(page, false)
  await speed.click()
  await speed.selectOption('15')
  await page.keyboard.press('2')
  await expect(page.getByTestId('product-open')).toHaveText('Velocity')
  await expect(speed).toHaveValue('15')
  // Space plays the loop and does not open the menu again.
  await length.click()
  await page.keyboard.press('Escape')
  await page.keyboard.press(' ')
  await expect(page.getByTestId('loop-play')).toHaveText('Pause')
  await expect(length).not.toBeFocused()
  await page.keyboard.press(' ')
  await expect.poll(keptSpeed).toBe(15)

  // A menu that was reached with the keyboard keeps it, as any menu does: a digit picks a speed there, and no product.
  await speed.focus()
  await page.keyboard.press('3')
  await expect(speed).toHaveValue(/^30?$/)
  await expect(speed).toBeFocused()
  await expect(page.getByTestId('product-open')).toHaveText('Velocity')

  // A speed without a name lies among the names where it belongs. From 7 a second, which reads "Normal", the arrows go to the next slower name and on to the faster ones.
  // Not on a Mac, where an arrow opens the list.
  if (process.platform !== 'darwin') {
    await speed.selectOption('7')
    await setSimple(page, true)
    await expect(pace.locator('option:checked')).toHaveText('Normal')
    await pace.focus()
    await page.keyboard.press('ArrowUp')
    await expect(speed).toHaveValue('6')
    await expect(pace.locator('option:checked')).toHaveText('Normal')
    await page.keyboard.press('ArrowDown')
    await expect(speed).toHaveValue('12')
    await page.keyboard.press('ArrowDown')
    await expect(pace.locator('option:checked')).toHaveText('Fast')
    await expect.poll(keptSpeed).toBe(12)
  }
  expect(errors).toEqual([])
  await app.close()
})

test('a start that could not read what was kept leaves the place of the map in the file alone', async () => {
  test.setTimeout(60_000)
  const profile = await freshProfile()
  const path = join(profile, 'settings.json')
  // Northwest of the radar, and nearer than a first start shows it.
  const place = { site: 'KTLX', lon: -97.9, lat: 35.6, zoom: 8.5 }
  await writeFile(path, JSON.stringify({ disclaimerAccepted: true, kept: { map: place } }))
  const { app, page, errors } = await openFake(feed, { waitFor: 'made-KTLX|REF|0', profile })
  const keptPlace = async () => (JSON.parse(await readFile(path, 'utf8')) as { kept: { map: typeof place } }).kept.map
  const box = (await page.locator('#map').boundingBox())!
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const there = await groundAt(page, middle.x, middle.y)
  expect(there.miles).toBeGreaterThan(30)

  /** Starts the page again with a file that cannot be read the first time, as when another program holds it for a moment. Saving works. */
  const startUnread = async () => {
    await app.evaluate(({ ipcMain }, kept) => {
      let failed = false
      ipcMain.removeHandler('kept:load')
      ipcMain.handle('kept:load', () => {
        if (failed) return kept
        failed = true
        throw new Error('EBUSY: resource busy or locked')
      })
    }, { ...FIRST_KEPT, map: place })
    await page.reload()
    await page.locator('body[data-ready="true"][data-map="ready"][data-drawn="made-KTLX|REF|0"]').waitFor()
  }

  // The map starts over the radar, as on a first start. Nobody chose that place, so it is not written, also when the window changes its size.
  await startUnread()
  expect((await groundAt(page, middle.x + 8, middle.y)).miles).toBeLessThan(5)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1300, 800))
  await page.waitForTimeout(1500)
  expect(await keptPlace()).toEqual(place)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1440, 900))
  // Once the file can be read, the map goes back to where it was the last time.
  await expect.poll(async () => (await groundAt(page, middle.x, middle.y)).miles, { timeout: 10_000 }).toBeGreaterThan(30)
  const back = await groundAt(page, middle.x, middle.y)
  expect(Math.abs(back.miles - there.miles)).toBeLessThan(0.3)
  expect(Math.abs(back.degrees - there.degrees)).toBeLessThanOrEqual(1)
  await page.waitForTimeout(600)
  expect(await keptPlace()).toEqual(place)

  // A map that was moved meanwhile stays where it was put, and that place is kept once the file can be read.
  await startUnread()
  await page.mouse.move(middle.x, middle.y)
  await page.mouse.down()
  await page.mouse.move(middle.x - 160, middle.y + 90, { steps: 10 })
  await page.waitForTimeout(300) // Let go of a still map, so that it does not glide on.
  await page.mouse.up()
  const moved = await groundAt(page, middle.x, middle.y)
  expect(moved.miles).toBeGreaterThan(5)
  await page.waitForTimeout(1000)
  expect(await keptPlace()).toEqual(place)
  await expect.poll(keptPlace, { timeout: 10_000 }).not.toEqual(place)
  expect((await keptPlace()).site).toBe('KTLX')
  expect(Math.abs((await groundAt(page, middle.x, middle.y)).miles - moved.miles)).toBeLessThan(0.3)
  // The base map comes from the network here, and a tile that is missing there is not what this is about.
  expect(errors.filter((error) => !error.startsWith('Failed to load resource'))).toEqual([])
  await app.close()
})
