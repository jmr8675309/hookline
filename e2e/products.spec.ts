import { expect, test } from '@playwright/test'
import { colorAt, FOLDED_RGB, PALETTES } from '../src/core/colors'
import { CATALOG, infoOf, MAKERS, SIMPLE } from '../src/core/products/catalog'
import type { Alert, AlertKind } from '../src/core/alerts'
import type { Moment, Product } from '../src/core/types'
import type { Storm, TiltInfo } from '../src/shared/api'
import { asked, changeAnswer, countOf, drawn, KTLX, openFake, PAEC, pick, pixelsOf, saved, scanInfo, sendAlerts, sendStatus, sendStorms, setPanes, setSize, type FakeFeed, tiltTo, setSimple } from './fake'
import { pixelOf } from './launch'

const ALL: Moment[] = ['REF', 'VEL', 'SW', 'ZDR', 'RHO', 'PHI']
const hot = { code: 210 }
const HOT = colorAt(PALETTES.REF, 72)
const ready = { waitFor: 'made-KTLX|REF|0' }
const open = (more: Partial<FakeFeed> = {}, options: { waitFor?: string } = ready) =>
  openFake({ sites: [KTLX, PAEC], last: 'KTLX', scans: { KTLX: hot, PAEC: hot }, ...more }, options)
const storm = (fromDeg: number, knots: number): Storm => ({ id: 'A1', lat: 34.6, lon: -98.2, movement: { fromDeg, knots }, forecast: [], details: null })

test('the first start is simple: few products, plain words, no angles', async () => {
  const { app, page, errors } = await open({ view: null })
  const names = await page.locator('#product-list button > span').allInnerTexts()
  expect(names).toEqual(SIMPLE.map((p) => infoOf(p).plain))
  await expect(page.getByTestId('mode-simple')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('heading-0').locator('b')).toHaveText('Rain and snow')
  await expect(page.getByTestId('product-open')).toHaveText('Rain and snow')
  await expect(page.getByTestId('card-help')).toHaveText(infoOf('REF').help)
  await expect(page.locator('#tilts')).not.toContainText('°')
  await expect(page.getByTestId('tilt-open')).toHaveText('Height: Low')
  await page.mouse.move(700, 300)
  await expect(page.getByTestId('readout')).toHaveText(/^Hail likely +\d+ mi from the radar$/)
  await page.keyboard.press('3')
  await page.locator('body[data-drawn="made-KTLX|CLEAN|0"]').waitFor()
  await expect(page.getByTestId('card-maker')).toHaveText(MAKERS.hookline)
  await setSimple(page, false)
  await expect(page.locator('#product-list h2')).toHaveText(['Main', 'Storms', 'Rain and snow', 'Fine detail'])
  await expect(page.locator('#tilts')).toContainText('0.5°')
  await expect(page.getByTestId('card-maker')).toHaveText(MAKERS.hookline)
  expect((await saved(app)).at(-1)).toMatchObject({ simple: false, panes: 1 })
  expect((await saved(app)).at(-1)!.products[0]).toBe('CLEAN')
  expect(errors).toEqual([])
  await app.close()
})

test('a main process that refuses the saved view does no harm', async () => {
  const { app, page, errors } = await open({ view: 'refused' })
  await expect(page.getByTestId('mode-simple')).toHaveAttribute('aria-pressed', 'true')
  expect(errors).toEqual([])
  await app.close()
})

test('the menu holds every product, and closes by itself', async () => {
  const { app, page } = await open()
  const [more, menu] = [page.getByTestId('product-open'), page.getByTestId('product-pop')]
  await expect(menu).toBeHidden()
  await page.getByTestId('storms-open').click()
  await more.click()
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  expect(await page.locator('#product-list button').count()).toBe(CATALOG.length)
  await expect(page.locator('#product-list').getByRole('group')).toHaveCount(4)
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(page.getByTestId('storms')).toBeVisible() // Only the topmost thing closes.
  await more.click()
  await page.mouse.click(700, 500)
  await expect(menu).toBeHidden()
  await pick(page, 'TOPS')
  await expect(menu).toBeHidden()
  await page.locator('body[data-drawn="made-KTLX|TOPS|0"]').waitFor()
  await expect(more).toContainText('Echo tops')
  // With the keyboard alone.
  await more.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('product-REF')).toBeFocused()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await page.locator('body[data-drawn="made-KTLX|CLEAN|0"]').waitFor()
  await expect(menu).toBeHidden()
  await app.close()
})

test('the menu explains the product under the pointer or the keyboard, before it is chosen', async () => {
  const tilts: TiltInfo[] = [{ elevationDeg: 0.5, moments: ALL }, { elevationDeg: 0.9, moments: ['REF', 'RHO'] }]
  const { app, page, errors } = await open({ scans: { KTLX: { ...hot, tilts } } })
  const [help, maker, menu] = [page.getByTestId('card-help'), page.getByTestId('card-maker'), page.getByTestId('product-pop')]
  const top = async (id: Product) => (await page.getByTestId(`product-${id}`).boundingBox())!.y
  for (const simple of [false, true]) {
    await setSimple(page, simple)
    await page.getByTestId('product-open').click()
    await expect(help).toHaveText(infoOf('REF').help)
    const [before, height] = [await top('REF'), (await menu.boundingBox())!.height]
    for (const { id, help: text, by } of CATALOG.filter((p) => !simple || SIMPLE.includes(p.id))) {
      await page.getByTestId(`product-${id}`).hover()
      await expect(help).toHaveText(text)
      await expect(maker).toHaveText(MAKERS[by])
      await expect(maker).toHaveAttribute('data-by', by)
      // The list stays where it is, or the pointer would land on another product.
      expect({ id, top: await top('REF'), height: (await menu.boundingBox())!.height }).toEqual({ id, top: before, height })
    }
    await page.mouse.move(700, 60) // Off the menu: the chosen one again.
    await expect(help).toHaveText(infoOf('REF').help)
    await expect(maker).toHaveText(MAKERS.measured)
    await expect(menu).toBeVisible()
    await page.keyboard.press('Escape')
  }
  await setSimple(page, false)
  // With the keyboard alone. Nothing is chosen by reading.
  await page.getByTestId('product-open').focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(page.getByTestId('product-CLEAN')).toBeFocused()
  await expect(help).toHaveText(infoOf('CLEAN').help)
  await expect(maker).toHaveText(MAKERS.hookline)
  await page.getByTestId('product-TOPS').hover() // Whichever moved last.
  await expect(help).toHaveText(infoOf('TOPS').help)
  await page.keyboard.press('Tab')
  await expect(help).toHaveText(infoOf('SRV').help)
  await expect(page.getByTestId('product-REF')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await page.getByTestId('product-open').click()
  await expect(help).toHaveText(infoOf('REF').help) // A closed menu forgets what was looked at.
  // One that cannot be had right now can still be read about, and a click on it changes nothing.
  await page.keyboard.press('Escape')
  await page.keyboard.press(']')
  await page.locator('body[data-drawn="made-KTLX|REF|1"]').waitFor()
  await page.getByTestId('product-open').click()
  await expect(page.getByTestId('product-ZDR')).toHaveAttribute('aria-disabled', 'true')
  await page.getByTestId('product-ZDR').click({ force: true })
  await expect(menu).toBeVisible()
  await expect(help).toHaveText(infoOf('ZDR').help)
  await page.keyboard.press('Escape')
  await page.keyboard.press('[')
  // Other colors on the map: the help of that product no longer names Hookline's own, chosen or not.
  await pick(page, 'CLEAN')
  await page.getByTestId('colors-open').click()
  await page.getByTestId('palette-greenred').click()
  await page.getByTestId('colors-open').click()
  await pick(page, 'REF')
  await page.getByTestId('product-open').click()
  await page.getByTestId('product-CLEAN').hover()
  await expect(help).toHaveText(infoOf('CLEAN').helpOtherColors!)
  await page.getByTestId('product-REF').hover()
  await expect(help).toHaveText(infoOf('REF').help)
  expect(errors).toEqual([])
  await app.close()
})

test('the tilt menu says what a tilt is, and the simple view calls it height', async () => {
  const tilts: TiltInfo[] = [{ elevationDeg: 0.5, moments: ALL }, { elevationDeg: 2.4, moments: ['REF'] }, { elevationDeg: 6, moments: ALL }]
  const { app, page, errors } = await open({ scans: { KTLX: { ...hot, tilts } }, view: { products: ['CLEAN'] } }, { waitFor: 'made-KTLX|CLEAN|0' })
  const [help, button, steps] = [page.getByTestId('tilt-help'), page.getByTestId('tilt-open'), page.locator('#tilts button')]
  for (const { simple, label, names, why } of [
    { simple: false, label: 'Tilt 0.5°', names: ['0.5°', '2.4°', '6.0°'], why: 'Velocity: not at this tilt' },
    { simple: true, label: 'Height: Low', names: ['Low', 'Middle', 'High'], why: 'Wind: not at this height' },
  ]) {
    await setSimple(page, simple)
    await expect(button).toHaveText(label)
    await expect(help).toBeHidden()
    await button.click()
    await expect(help).toBeVisible()
    await expect(help).toHaveText('The radar scans in circles at several angles. A higher angle looks higher into the storm.')
    await expect(steps).toHaveText(names)
    // The sentence comes first, then the tilts with the lowest at the bottom.
    const said = (await help.boundingBox())!
    const tops = await Promise.all((await steps.all()).map(async (b) => (await b.boundingBox())!.y))
    expect(Math.min(...tops)).toBeGreaterThanOrEqual(said.y + said.height)
    expect(tops).toEqual([...tops].sort((a, b) => b - a))
    await expect(steps.nth(1)).toHaveAttribute('title', why)
    await page.keyboard.press('Escape')
  }
  await tiltTo(page, 2)
  await page.locator('body[data-drawn="made-KTLX|CLEAN|2"]').waitFor()
  await expect(button).toHaveText('Height: High')
  await setSimple(page, false)
  await expect(button).toHaveText('Tilt 6.0°')
  expect(errors).toEqual([])
  await app.close()
})

test('a product that a height has nothing for says so in the words of the view, in the menu and on its map', async () => {
  // The middle tilt has no wind. With two maps it can still be chosen, for the other map.
  const tilts: TiltInfo[] = [{ elevationDeg: 0.5, moments: ALL }, { elevationDeg: 2.4, moments: ['REF'] }, { elevationDeg: 6, moments: ALL }]
  const { app, page, errors } = await open({ scans: { KTLX: { ...hot, tilts } }, view: { simple: true, panes: 2, products: ['REF', 'CLEAN'] } })
  const [wind, onMap] = [page.getByTestId('product-CLEAN').locator('small'), page.getByTestId('message-1')]
  await expect(page.getByTestId('tilt-open')).toHaveText('Height: Low')
  await expect(onMap).toBeHidden()
  await tiltTo(page, 1)
  await drawn(page, 0, 'made-KTLX|REF|1')
  await expect(page.getByTestId('tilt-open')).toHaveText('Height: Middle')
  await expect(onMap).toHaveText('Wind: not at this height.')
  await expect(page.locator('#tilts')).toHaveAttribute('aria-label', 'Height of the beam') // For a screen reader.
  await page.getByTestId('product-open').click()
  await expect(wind).toHaveText('Not at this height')
  expect(await page.locator('#product-list').innerText()).not.toMatch(/tilt/i)
  await page.keyboard.press('Escape')
  // The full view keeps the radar's word, in both places.
  await setSimple(page, false)
  await expect(page.getByTestId('tilt-open')).toHaveText('Tilt 2.4°')
  await expect(onMap).toHaveText('Velocity: not at this tilt.')
  await expect(page.locator('#tilts')).toHaveAttribute('aria-label', 'Beam tilt')
  await page.getByTestId('product-open').click()
  await expect(wind).toHaveText('Not at this tilt')
  await page.keyboard.press('Escape')
  await setSimple(page, true)
  await expect(onMap).toHaveText('Wind: not at this height.')
  expect(errors).toEqual([])
  await app.close()
})

test('the bar names its keys, the menu numbers the first six products, and maps are counted in words', async () => {
  const { app, page, errors } = await open()
  const count = page.getByTestId('panes-open')
  await expect(count).toHaveText('1 map')
  await count.click()
  await expect(page.locator('#panes button')).toHaveText(['1 map', '2 maps', '4 maps', '8 maps'])
  await page.getByTestId('panes-4').click()
  await expect(count).toHaveText('4 maps')
  await setPanes(page, 1)
  await expect(count).toHaveText('1 map')
  for (const [id, key] of [['product-open', 'Keys 1 to 6'], ['tilt-open', '[ and ]'], ['loop-play', 'Space'], ['loop-track', ', and .']] as const) {
    expect(await page.getByTestId(id).getAttribute('title'), id).toContain(key)
  }
  for (const simple of [false, true]) {
    await setSimple(page, simple)
    const first: Product[] = simple ? [...SIMPLE] : ['REF', 'CLEAN', 'SRV', 'RHO', 'ZDR', 'CREF']
    await page.getByTestId('product-open').click()
    const keys = await page.locator('#product-list button').evaluateAll((buttons) => buttons.flatMap((b) => {
      const [name, key] = [b.querySelector('span')!, b.querySelector('kbd')!]
      if (!key.textContent) return []
      const words = document.createRange()
      words.selectNodeContents(name)
      // The number stands right behind the name, on its last line if it has two, and is not read out as part of it.
      const [last, box, edge] = [[...words.getClientRects()].at(-1)!, key.getBoundingClientRect(), b.getBoundingClientRect()]
      const clear = box.left >= last.right && box.left < last.right + 12 && box.right <= edge.right && box.top >= last.top - 2 && box.bottom <= last.bottom + 2
      return [{ product: (b as HTMLElement).dataset['product'], key: key.textContent, shortcut: b.getAttribute('aria-keyshortcuts'), clear, unread: key.getAttribute('aria-hidden') }]
    }))
    expect(keys).toEqual(first.map((product, i) => ({ product, key: String(i + 1), shortcut: String(i + 1), clear: true, unread: 'true' })))
    await page.keyboard.press('Escape')
    // Each number is the key that really chooses it.
    for (const [i, product] of [...first.entries()].reverse()) {
      await page.keyboard.press(String(i + 1))
      await expect(page.getByTestId(`product-${product}`)).toHaveAttribute('aria-pressed', 'true')
    }
  }
  expect(errors).toEqual([])
  await app.close()
})

test('the color bar says where values go on past its ends', async () => {
  // 30 m/s away, everywhere, in Hookline's own velocity, and far enough out to lie under the bar too.
  const { app, page, errors } = await open({ answers: { CLEAN: { code: 25_500, scale: 100, offset: 22_500, gates: 4000 }, ZDR: { code: 160, scale: 16, offset: 128 } } })
  const [labels, scale, readout] = [page.getByTestId('legend-labels').locator('span'), page.locator('.legend .scale'), page.getByTestId('readout')]
  // Reflectivity has no such end, so its bar says nothing.
  await expect(labels).toHaveText(['0', '10', '20', '30', '40', '50', '60', '70', '80'])
  await expect(scale).not.toHaveAttribute('title')
  await pick(page, 'CLEAN')
  await page.locator('body[data-drawn="made-KTLX|CLEAN|0"]').waitFor()
  await expect(labels).toHaveText(['≤-135', '-90', '-45', '0', '45', '90', '135+'])
  await expect(scale).toHaveAttribute('title', 'Everything above 134 mph is drawn in the same color, and so is everything below -134 mph.')
  // The bar lets the pointer through to the map, so the reading under it goes on.
  const bar = (await page.getByTestId('legend-bar').boundingBox())!
  const over = { x: bar.x + bar.width / 2, y: bar.y + bar.height / 2 }
  const view = page.locator('#view')
  expect(await page.evaluate(({ x, y }) => document.querySelector('#view')!.contains(document.elementFromPoint(x, y)), over)).toBe(true)
  await expect(view).not.toHaveAttribute('title')
  await page.mouse.move(over.x, over.y)
  await expect(readout).toContainText('67 mph away')
  // While the pointer rests there the map says the bar's sentence, and no longer once it has left.
  await expect(view).toHaveAttribute('title', 'Everything above 134 mph is drawn in the same color, and so is everything below -134 mph.')
  await page.mouse.move(over.x, bar.y - 150)
  await expect(view).not.toHaveAttribute('title')
  await pick(page, 'ZDR')
  await page.locator('body[data-drawn="made-KTLX|ZDR|0"]').waitFor()
  await expect(labels).toHaveText(['≤-4', '-2', '0', '2', '4', '6', '8+'])
  await expect(scale).toHaveAttribute('title', 'Everything above 8 dB is drawn in the same color, and so is everything below -4 dB.')
  // With a lowest value shown, the low end and the sentence speak only of what is still drawn.
  await page.getByTestId('colors-open').click()
  const lowest = page.getByTestId('colors-lowest')
  await lowest.fill('-4')
  await lowest.press('Enter')
  await expect(labels).toHaveText(['-4', '-2', '0', '2', '4', '6', '8+'])
  await expect(scale).toHaveAttribute('title', 'Everything above 8 dB is drawn in the same color.')
  await lowest.fill('-6')
  await lowest.press('Enter')
  await expect(labels).toHaveText(['≤-4', '-2', '0', '2', '4', '6', '8+'])
  await expect(scale).toHaveAttribute('title', 'Everything above 8 dB is drawn in the same color, and so is everything from -6 dB to -4 dB. Nothing below -6 dB is drawn.')
  await page.getByTestId('colors-reset-all').click()
  await expect(scale).toHaveAttribute('title', 'Everything above 8 dB is drawn in the same color, and so is everything below -4 dB.')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('colors')).toBeHidden()
  await pick(page, 'TOPS')
  await page.locator('body[data-drawn="made-KTLX|TOPS|0"]').waitFor()
  await expect(labels.last()).toHaveText('70')
  await expect(scale).not.toHaveAttribute('title')
  // The simple view keeps numbers where it has no names for them, and its names as they were.
  await setSimple(page, true)
  await pick(page, 'CLEAN')
  await page.locator('body[data-drawn="made-KTLX|CLEAN|0"]').waitFor()
  await expect(labels).toHaveText(['≤-135', '-90', '-45', '0', '45', '90', '135+'])
  await expect(scale).toHaveAttribute('title', /^Everything above 134 mph/)
  await pick(page, 'REF')
  await page.locator('body[data-drawn="made-KTLX|REF|0"]').waitFor()
  await expect(labels.last()).toHaveText('Hail likely')
  await expect(scale).not.toHaveAttribute('title')
  await pick(page, 'MESHMAX')
  await page.locator('body[data-drawn="made-KTLX|MESHMAX|0"]').waitFor()
  await expect(labels.last()).toHaveText('Baseball')
  await expect(scale).not.toHaveAttribute('title')
  expect(errors).toEqual([])
  await app.close()
})

test('the map under a color bar still answers a click, the wheel and a drag', async () => {
  // Velocity: a bar with marked ends, which has a sentence to say. Far enough out to lie under the bar and beyond.
  const { app, page, errors } = await open({ answers: { CLEAN: { code: 25_500, scale: 100, offset: 22_500, gates: 4000 } } })
  await pick(page, 'CLEAN')
  await page.locator('body[data-drawn="made-KTLX|CLEAN|0"]').waitFor()
  await expect(page.locator('.legend .scale')).toHaveAttribute('title', /^Everything above/)
  const [box, bar] = [(await page.locator('#map').boundingBox())!, (await page.getByTestId('legend-bar').boundingBox())!]
  const over = { x: bar.x + bar.width / 2, y: bar.y + bar.height / 2 }
  // A storm on the ground that lies under the middle of the bar. A click there opens it.
  const world = 512 * 2 ** 7
  const [dx, dy] = [over.x - box.x - box.width / 2, over.y - box.y - box.height / 2]
  const lon = KTLX.lon + (dx / world) * 360
  const lat = (Math.atan(Math.sinh(Math.asinh(Math.tan((KTLX.lat * Math.PI) / 180)) - (dy / world) * 2 * Math.PI)) * 180) / Math.PI
  const details = { tvs: false, hail: null, vil: 5, maxDbz: 52, topKft: 30 }
  await sendStorms(app, { site: 'KTLX', storms: [{ ...storm(225, 40), lon, lat, details }] })
  await expect(page.getByTestId('storms-open')).toHaveText('Storms 1')
  await page.mouse.click(over.x, over.y)
  await expect(page.getByTestId('storm')).toContainText('Storm A1')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('storms')).toBeHidden()

  /** How far from the radar the ground is at a fixed place of the window, away from the bar. */
  const far = { x: box.x + box.width / 2 + 200, y: box.y + box.height / 2 - 100 }
  const miles = async () => {
    await page.mouse.move(far.x, far.y)
    await expect(page.getByTestId('readout')).toContainText(' mi at ')
    return Number(/([\d.]+) mi at /.exec(await page.getByTestId('readout').innerText())![1])
  }
  const before = await miles()
  await page.mouse.move(over.x, over.y)
  await page.mouse.wheel(0, -300)
  await page.waitForTimeout(900)
  const zoomed = await miles()
  expect(Math.abs(zoomed - before)).toBeGreaterThan(5)
  await page.mouse.move(over.x, over.y)
  await page.mouse.down()
  await page.mouse.move(over.x + 150, over.y - 80, { steps: 10 })
  await page.waitForTimeout(300) // Let go of a still map, so that it does not glide on.
  await page.mouse.up()
  await page.waitForTimeout(600)
  const dragged = await miles()
  console.log(`miles from the radar at one place of the window: ${before}, after the wheel on the bar ${zoomed}, after a drag from the bar ${dragged}`)
  expect(Math.abs(dragged - zoomed)).toBeGreaterThan(5)

  // With several maps the one map lies over the map under the pointer, and says the sentence of that one's bar.
  await setPanes(page, 4)
  await drawn(page, 0, 'made-KTLX|CLEAN|0')
  const view = page.locator('#view')
  const small = (await page.getByTestId('pane-0').getByTestId('legend-bar').boundingBox())!
  await page.mouse.move(small.x + small.width / 2, small.y + small.height / 2)
  await expect(view).toHaveAttribute('title', /^Everything above 134 mph/)
  await page.mouse.move(small.x + small.width / 2, small.y - 120)
  await expect(view).not.toHaveAttribute('title')
  expect(errors).toEqual([])
  await app.close()
})

test('a product that cannot be had says why, and does nothing', async () => {
  const tilts: TiltInfo[] = [{ elevationDeg: 0.5, moments: ALL }, { elevationDeg: 0.9, moments: ['REF', 'RHO'] }, { elevationDeg: 6, moments: ALL }]
  const { app, page } = await open({ scans: { KTLX: { ...hot, tilts } } })
  await page.keyboard.press(']')
  await page.locator('body[data-drawn="made-KTLX|REF|1"]').waitFor()
  const wind = page.getByTestId('product-CLEAN')
  await expect(wind).toHaveAttribute('aria-disabled', 'true')
  await expect(wind).toContainText('Not at this tilt')
  await page.getByTestId('product-open').click()
  await expect(wind.locator('small')).toHaveCSS('color', 'rgb(152, 156, 160)') // Bright enough to read.
  await wind.focus() // It can still be reached.
  await expect(wind).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('2')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('product-REF')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press(']')
  await page.getByTestId('product-open').click()
  await expect(page.getByTestId('product-KDP')).toContainText('Low tilts only')
  await page.keyboard.press('Escape')
  // A tilt without the product on screen is passed over.
  await page.keyboard.press('2')
  await page.locator('body[data-drawn="made-KTLX|CLEAN|2"]').waitFor()
  await page.keyboard.press('[')
  await page.locator('body[data-drawn="made-KTLX|CLEAN|0"]').waitFor()
  await app.close()
})

test('wind inside storms needs their movement, says so, and says which it used', async () => {
  // Velocity from Hookline has 16-bit codes. 10 m/s away from the radar, everywhere.
  const { app, page } = await open({ answers: { CLEAN: { code: 23_500, scale: 100, offset: 22_500 } } })
  await page.keyboard.press('2')
  await page.locator('body[data-drawn="made-KTLX|CLEAN|0"]').waitFor()
  expect(await countOf(app, page, colorAt(PALETTES.CLEAN, 10))).toBeGreaterThan(100_000)
  await page.keyboard.press('3')
  await expect(page.getByTestId('message-0')).toHaveText('Waiting for the movement of the storms.')
  await sendStorms(app, { site: 'KTLX', storms: [], timeMs: null })
  await expect(page.getByTestId('message-0')).toContainText('gives no storm movement')
  expect(await countOf(app, page, colorAt(PALETTES.CLEAN, 10))).toBe(0)
  // Storms from the south at 10 m/s. North of the radar that is taken away, south of it added.
  await sendStorms(app, { site: 'KTLX', storms: [storm(180, 10 / 0.514444)] })
  await page.locator('body[data-drawn="made-KTLX|SRV|0"]').waitFor()
  await expect(page.getByTestId('message-0')).toBeHidden()
  await expect(page.getByTestId('heading-0')).toContainText('storm movement taken out: from 180° at 22 mph')
  await expect(page.getByTestId('card-maker')).toHaveText(MAKERS.hookline)
  const box = (await page.locator('#map').boundingBox())!
  const readout = page.getByTestId('readout')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 150)
  await expect(readout).toContainText('0 mph')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 100)
  await expect(readout).toContainText('45 mph away')
  expect((await asked(app)).filter((a) => a.includes('CLEAN'))).toHaveLength(1)
  await app.close()
})

test('no picture is a calm sentence, and trouble is tried again', async () => {
  const none = 'Rain amounts come from the radar about every five minutes. There are none right now.'
  const { app, page } = await open({ answers: { RAINT: { none }, TOPS: { fails: true } } })
  await pick(page, 'RAINT')
  await expect(page.getByTestId('message-0')).toHaveText(none)
  expect(await countOf(app, page, HOT)).toBe(0)
  await expect(page.locator('.legend')).toBeHidden()
  await expect(page.getByTestId('scan-age')).toHaveText('')
  await pick(page, 'TOPS')
  await expect(page.getByTestId('message-0')).toHaveText('Could not load this picture. Trying again.')
  await changeAnswer(app, 'TOPS', { code: 42, scale: 1, offset: 2 })
  await page.locator('body[data-drawn="made-KTLX|TOPS|0"]').waitFor({ timeout: 8000 })
  await expect(page.getByTestId('message-0')).toBeHidden()
  await app.close()
})

test('a slow picture neither hides behind the old one nor replaces a newer choice', async () => {
  const { app, page } = await open({ answers: { TOPS: { delayMs: 2000, code: 42, scale: 1, offset: 2 } } })
  await pick(page, 'TOPS')
  await expect(page.getByTestId('message-0')).toHaveText('Loading')
  expect(await countOf(app, page, HOT)).toBe(0)
  await page.keyboard.press('1')
  await page.locator('body[data-drawn="made-KTLX|REF|0"]').waitFor()
  await page.waitForTimeout(2500)
  await expect(page.locator('body')).toHaveAttribute('data-drawn', 'made-KTLX|REF|0')
  expect(await countOf(app, page, HOT)).toBeGreaterThan(50_000)
  await app.close()
})

test('a sweep with nothing in it, and values that are only a lower limit', async () => {
  const { app, page, errors } = await open({ answers: { VIL: { rows: 0, gates: 0 }, RATE: { rows: 360, gates: 0 }, TOPS: { code: 128 + 42, scale: 1, offset: 2, atLeastBit: 128 } } })
  for (const product of ['VIL', 'RATE'] as Product[]) {
    await pick(page, product)
    await page.locator(`body[data-drawn="made-KTLX|${product}|0"]`).waitFor()
    await expect(page.getByTestId('message-0')).toHaveText('Nothing to show here right now.')
    await page.mouse.move(700, 300)
    await expect(page.getByTestId('readout')).toHaveText('')
  }
  await pick(page, 'TOPS')
  await page.locator('body[data-drawn="made-KTLX|TOPS|0"]').waitFor()
  expect(await countOf(app, page, colorAt(PALETTES.TOPS, 40))).toBeGreaterThan(100_000)
  await page.mouse.move(700, 300)
  await expect(page.getByTestId('readout')).toHaveText(/^at least 40,000 ft +[\d.]+ mi from the radar$/)
  expect(errors).toEqual([])
  await app.close()
})

for (const [name, site, west, north] of [['Oklahoma', KTLX, -98.4, 36.1], ['past the date line', { ...PAEC, lat: 64.5, lon: 179.6 }, 178.6, 65.1]] as const) {
  test(`grid cells lie exactly where they belong: ${name}`, async () => {
    const [cols, rows, stepDeg] = [240, 120, 0.01]
    // A block of cells far from the middle, and one of a single cell.
    const block = Array.from({ length: 20 }, (_, r) => Array.from({ length: 30 }, (_, c) => (90 + r) * cols + 190 + c)).flat()
    const { app, page } = await openFake({
      sites: [site], last: site.id, scans: { [site.id]: hot }, view: { products: ['MESHMAX'] },
      answers: { MESHMAX: { code: 502, scale: 10, offset: 2, minutesOld: 7, grid: { west, north, stepDeg, cols, rows, cells: [...block, 10 * cols + 10] } } },
    }, { waitFor: `made-${site.id}|MESHMAX|0` })
    const { pixels, box } = await pixelsOf(app, page, colorAt(PALETTES.MESHMAX, 50))
    const view = { center: [site.lon, site.lat] as [number, number], zoom: 7 }
    const corner = (col: number, row: number) => pixelOf(west + col * stepDeg, north - row * stepDeg, view, box.width, box.height)
    const [a, b, one, two] = [corner(190, 90), corner(220, 110), corner(10, 10), corner(11, 11)]
    const inside = ([x, y]: [number, number], from: { x: number; y: number }, to: { x: number; y: number }) => x > from.x - 0.05 && x < to.x + 0.05 && y > from.y - 0.05 && y < to.y + 0.05
    expect(pixels.filter((p) => !inside(p, a, b) && !inside(p, one, two))).toEqual([])
    expect(pixels.filter((p) => inside(p, a, b)).length).toBeGreaterThan((b.x - a.x) * (b.y - a.y) * 0.75) // Roads cover some.
    // The reading agrees at the very edge.
    for (const [off, text] of [[0.6, 'about 2.0 in hail (50 mm)'], [-0.6, 'No hail found']] as const) {
      await page.mouse.move(box.x + a.x + off, box.y + (a.y + b.y) / 2)
      await expect(page.getByTestId('readout')).toContainText(text)
    }
    await expect(page.getByTestId('readout')).not.toContainText('°')
    await expect(page.getByTestId('scan-age')).toHaveText('7 min old') // The grid's own age.
    await expect(page.getByTestId('card-maker')).toHaveText(MAKERS.mrms)
    await app.close()
  })
}

test('kinds of precipitation are named, and only the ones that are there', async () => {
  const { app, page } = await open({ answers: { CLASS: { code: 60, scale: 10, offset: 0, lit: { rows: Array.from({ length: 180 }, (_, i) => i), gates: Array.from({ length: 900 }, (_, i) => i) } } } })
  await pick(page, 'CLASS')
  await page.locator('body[data-drawn="made-KTLX|CLASS|0"]').waitFor()
  await expect(page.getByTestId('legend-kinds').locator('li')).toHaveText(['Rain'])
  await expect(page.getByTestId('legend-bar')).toBeHidden()
  expect(await countOf(app, page, colorAt(PALETTES.CLASS, 6))).toBeGreaterThan(50_000)
  await app.close()
})

test('a scan still being made has a mark, and official pictures keep their own time', async () => {
  const { app, page } = await open({ scans: { KTLX: { ...hot, live: true, minutesOld: 3.5 } }, answers: { VIL: { code: 60, minutesOld: 12.5 } } })
  await expect(page.getByTestId('scan-live')).toBeVisible()
  await expect(page.getByTestId('scan-age')).toHaveText('3 min old')
  await pick(page, 'VIL')
  await expect(page.getByTestId('scan-age')).toHaveText('12 min old')
  await sendStatus(app, { site: 'KTLX', scan: { ...scanInfo('KTLX'), id: 'made-KTLX' } })
  await expect(page.getByTestId('scan-live')).toBeHidden()
  await app.close()
})

test('a new circle of a scan does not bring back a picture of the old one', async () => {
  const { app, page } = await open({ scans: { KTLX: { ...hot, live: true } } })
  await app.evaluate(() => Object.assign((globalThis as any).feed.scans, { 'KTLX-2': { code: 116, live: true }, 'KTLX-1': { code: 210, live: true, delayMs: 1200 } }))
  for (const id of ['made-KTLX-1', 'made-KTLX-2']) await sendStatus(app, { site: 'KTLX', scan: { ...scanInfo('KTLX'), id, live: true } })
  await page.locator('body[data-drawn="made-KTLX-2|REF|0"]').waitFor()
  await page.waitForTimeout(1500)
  await expect(page.locator('body')).toHaveAttribute('data-drawn', 'made-KTLX-2|REF|0')
  expect(await countOf(app, page, HOT)).toBe(0)
  await app.close()
})

test('airport radars show up closer in, can be picked, and mark their far sweep', async () => {
  const airport = { id: 'TOKC', name: 'Oklahoma City', lat: 35.276, lon: -97.51, elevM: 384 }
  const low: Moment[] = ['REF', 'VEL', 'SW']
  const tilts: TiltInfo[] = [{ elevationDeg: 0.5, moments: low }, { elevationDeg: 0.5, moments: ['REF'], far: true }, { elevationDeg: 3, moments: low }]
  const { app, page } = await open({ sites: [KTLX, airport], scans: { KTLX: hot, TOKC: { ...hot, tilts } } })
  const box = (await page.locator('#map').boundingBox())!
  const click = async (zoom: number) => {
    const p = pixelOf(airport.lon, airport.lat, { center: [KTLX.lon, KTLX.lat], zoom }, box.width, box.height)
    await page.mouse.click(box.x + p.x, box.y + p.y)
  }
  await click(7) // It has no mark here, so nothing can be hit by accident.
  await page.waitForTimeout(300)
  await expect(page.getByTestId('site-id')).toHaveText('KTLX')
  await page.locator('#view canvas').focus()
  await page.keyboard.press('=')
  await page.waitForTimeout(700)
  await click(8)
  await expect(page.getByTestId('site-id')).toHaveText('TOKC')
  await page.locator('body[data-drawn="made-TOKC|REF|0"]').waitFor()
  await expect(page.locator('#tilts button')).toHaveText(['0.5°', '0.5° far', '3.0°'])
  await tiltTo(page, 1)
  await page.locator('body[data-drawn="made-TOKC|REF|1"]').waitFor()
  await expect(page.locator('#tilts [aria-pressed="true"]')).toHaveText(['0.5° far'])
  await expect(page.getByTestId('product-ZDR')).toContainText('Not from airport radars')
  await pick(page, 'CREF')
  await page.keyboard.press('4') // Correlation: cannot be had, so nothing changes.
  await expect(page.getByTestId('heading-0').locator('b')).toHaveText('Composite reflectivity')
  await app.close()
})

test('names, help and buttons fit at every window size', async () => {
  const { app, page } = await open({ answers: { CLEAN: { code: 1, scale: 100, offset: 22_500 } } })
  await sendStorms(app, { site: 'KTLX', storms: [storm(225, 40)] })
  for (const [width, height] of [[1440, 900], [1280, 800], [900, 600]] as const) {
    await setSize(app, width, height)
    for (const simple of [false, true]) {
      await setSimple(page, simple)
      if (!simple) await pick(page, 'SRV')
      await page.waitForTimeout(300)
      const wrong = await page.evaluate(() => {
        const seen = [...document.querySelectorAll<HTMLElement>('#bar > *, #loop > *, #status > *, .heading, .heading *')].filter((e) => e.getClientRects().length > 0)
        const cut = seen.filter((e) => { const r = e.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth + 0.5 || r.top < 0 || r.bottom > innerHeight + 0.5 || e.scrollWidth > e.clientWidth + 1 })
        const foot = [...document.querySelectorAll('#bar > *, #status > *, .heading, .legend')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0)
        const over = foot.some((a, i) => foot.some((b, j) => i < j && a.left < b.right && b.left < a.right && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5))
        return { cut: cut.map((e) => e.dataset['testid'] ?? e.id), over }
      })
      expect({ width, simple, ...wrong }).toEqual({ width, simple, cut: [], over: false })
    }
    await setSimple(page, false)
    // No menu covers the bar or the strip with the notice, or leaves the window.
    for (const id of ['product', 'tilt', 'layers', 'panes']) {
      await page.getByTestId(`${id}-open`).click()
      await page.waitForTimeout(100)
      const menu = (await page.locator('.pop:popover-open').boundingBox())!
      expect(menu.x, id).toBeGreaterThanOrEqual(0)
      expect(menu.y, id).toBeGreaterThanOrEqual(0)
      expect(menu.x + menu.width, id).toBeLessThanOrEqual(await page.evaluate(() => innerWidth))
      expect(menu.y + menu.height, id).toBeLessThanOrEqual((await page.locator('#bar').boundingBox())!.y)
      await page.keyboard.press('Escape')
    }
  }
  await app.close()
})

test('the sentence of the last product does not stay under the name of the next one', async () => {
  const { app, page } = await open({ answers: { MESH: { code: 0 }, ROTATION: { delayMs: 2500, code: 30 }, TOPS: { fails: true } } })
  await pick(page, 'MESH')
  await expect(page.getByTestId('message-0')).toHaveText('Nothing to show here right now.')
  await pick(page, 'ROTATION')
  await expect(page.getByTestId('message-0')).toHaveText('Loading', { timeout: 1500 })
  await expect(page.getByTestId('scan-time')).toHaveText('')
  await drawn(page, 0, 'made-KTLX|ROTATION|0')
  await pick(page, 'TOPS')
  await expect(page.getByTestId('message-0')).toHaveText('Could not load this picture. Trying again.')
  await page.waitForTimeout(800)
  expect(await page.getByTestId('message-0').textContent()).toBe('Could not load this picture. Trying again.') // Without waiting for the next try.
  await app.close()
})

test('places that no radar covers are not drawn, and a map of nothing else is empty', async () => {
  const [cols, rows] = [400, 400]
  const grid = { west: KTLX.lon - 2, north: KTLX.lat + 2, stepDeg: 0.01, cols, rows }
  const { app, page } = await open({ answers: { MESH: { code: 1, scale: 10, offset: 3, grid }, MESHMAX: { code: 1, scale: 10, offset: 3, grid: { ...grid, cells: [5] } } } })
  await expect(page.getByTestId('message-0')).toBeHidden()
  for (const product of ['MESH', 'MESHMAX'] as const) {
    await pick(page, product)
    await drawn(page, 0, `made-KTLX|${product}|0`)
    await expect(page.getByTestId('message-0')).toHaveText('Nothing to show here right now.')
    expect(await countOf(app, page, FOLDED_RGB)).toBe(0)
  }
  await app.close()
})

test('a long name and a loaded loop leave every button of the bar free', async () => {
  const past = [{ minutesOld: 125, code: 100 }, { minutesOld: 62, code: 120, broken: true }, { minutesOld: 30, code: 120 }, { minutesOld: 1, code: 210 }]
  const tilts: TiltInfo[] = [{ elevationDeg: 0.5, moments: ALL }, { elevationDeg: 0.5, moments: ALL, far: true }, { elevationDeg: 1.5, moments: ALL }]
  const { app, page } = await open({ past, view: { products: ['ZDR'] }, scans: { KTLX: { ...hot, tilts } } }, { waitFor: 'made-KTLX|ZDR|0' })
  await page.keyboard.press(',')
  await expect(page.getByTestId('loop-note')).toHaveText('2 h 4 min, 1 missing')
  const crowded = () => page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>('#bar > :not(#loop), #loop > *')].map((e) => ({ name: e.dataset['testid'], r: e.getBoundingClientRect() })).filter(({ r }) => r.width > 0)
    return all.flatMap((a, i) => all.slice(i + 1).filter((b) => a.r.left < b.r.right - 0.5 && b.r.left < a.r.right - 0.5).map((b) => `${a.name} and ${b.name}`)).concat(all.filter((a) => a.r.right > innerWidth).map((a) => `${a.name} is cut off`))
  })
  // Squeezed, it would cut its own word.
  const play = async () => (await page.getByTestId('loop-play').boundingBox())!.width
  /** How much of the product's name is in sight, and how much of it had to give way, in pixels. */
  const name = () => page.locator('#product-open > span').evaluate((e) => ({ seen: e.clientWidth, cut: e.scrollWidth - e.clientWidth }))
  const bar = async (width: number) => {
    await setSize(app, width, 600)
    await page.waitForTimeout(300)
    return { width, over: await crowded(), play: await play(), ...(await name()) }
  }
  const free = (width: number) => ({ width, over: [], play: width > 1200 ? 60 : 48 })
  // Above and at every width where the bar changes, and the narrowest window.
  const widths = [1440, 1321, 1320, 1201, 1200, 1101, 1100, 1021, 1020, 1001, 961, 950, 900]
  for (const width of widths) expect(await bar(width)).toMatchObject({ ...free(width), cut: 0 })

  // The same on a day with storms: numbers on Storms and Warnings, and the hint that some warnings are switched off.
  const near = (kind: AlertKind, id: string): Alert => ({
    id, event: id, replaces: [], kind, title: `${kind} warning`, area: 'Some County, OK', facts: [], text: 'Text.', instruction: '', sender: 'NWS Norman OK',
    sentMs: Date.now() - 60_000, endsMs: Date.now() + 25 * 60_000, rings: [[[-97, 35.5], [-96.4, 35.5], [-96.4, 36.1], [-97, 36.1], [-97, 35.5]]],
  })
  await sendAlerts(app, [near('severe', 's1'), near('severe', 's2'), near('severe', 's3'), near('flood', 'f1'), near('flood', 'f2')])
  const strong = { tvs: false, hail: { chance: 0, severeChance: 0, maxInches: 0, under: false }, vil: 5, maxDbz: 52, topKft: 30 }
  await sendStorms(app, { site: 'KTLX', storms: Array.from({ length: 12 }, (_, i) => ({ ...storm(250, 35), id: `A${i}`, lon: -98 + i * 0.1, details: strong })) })
  await expect(page.getByTestId('storms-open')).toHaveText('Storms 12')
  await expect(page.getByTestId('alerts-open')).toHaveText('Warnings 3 +2 hidden')
  // The name stays whole down to a window of 961 px. Narrower than that it may end in "…", and enough of it stays to know it by.
  for (const width of widths) {
    const now = await bar(width)
    expect(now).toMatchObject(free(width))
    if (width > 960) expect(now).toMatchObject({ width, cut: 0 })
    else expect(now.seen, `the name at ${width}`).toBeGreaterThan(90)
  }
  await expect(page.getByTestId('alerts-hidden-count')).toBeVisible()

  // The longest words: eight maps and the far sweep of an airport radar. First in the narrowest window, where the name gives way and no button does.
  await setPanes(page, 8)
  await expect(page.getByTestId('panes-open')).toHaveText('8 maps')
  await tiltTo(page, 1)
  await expect(page.getByTestId('tilt-open')).toHaveText('Tilt 0.5° far')
  expect(await bar(900)).toMatchObject(free(900))
  expect((await name()).seen).toBeGreaterThan(90)
  await expect(page.getByTestId('product-open')).toHaveText('Differential reflectivity (ZDR)')
  await expect(page.getByTestId('heading-0').locator('b')).toHaveText('Differential reflectivity (ZDR)')
  // Then just above each width where the bar changes: there the name is whole.
  for (const width of [1021, 1101, 1201, 1321]) expect(await bar(width)).toMatchObject({ ...free(width), cut: 0 })
  // The simple view has short names and one menu, and room for all of it in the narrowest window.
  await setSimple(page, true)
  await expect(page.getByTestId('tilt-open')).toHaveText('Height: Low, far')
  for (const width of [1201, 900]) expect(await bar(width)).toMatchObject({ ...free(width), cut: 0 })

  // A Mac writes the same words in its own font, and no Mac was at hand to measure them. So the letters of this
  // computer's font are set 0.5 px apart, which makes every word of the bar about 7% wider. The rule is put on every
  // element, because a button does not take the letter spacing of the page around it.
  const warnings = async () => (await page.getByTestId('alerts-open').boundingBox())!.width
  const before = await warnings()
  await page.evaluate(() => {
    const wider = new CSSStyleSheet()
    wider.replaceSync('* { letter-spacing: 0.5px !important }')
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, wider]
  })
  expect(await warnings()).toBeGreaterThan(before + 5)
  /** Words that do not fit their own button, the hint that some warnings are hidden, and whether About is in the window. */
  const fit = () => page.evaluate(() => {
    const box = (e: Element) => e.getBoundingClientRect()
    // Every part but the time line, which holds no words. Of the product's button only the name inside may give way.
    const parts = [...document.querySelectorAll<HTMLElement>('#bar > button, #loop > :is(button, select, span)')].filter((e) => box(e).width > 0)
    const [hint, about] = [document.querySelector('[data-testid="alerts-hidden-count"]')!, document.querySelector('#about-open')!]
    return {
      clipped: parts.filter((e) => e.scrollWidth > e.clientWidth + 1 || box(e).left < 0).map((e) => e.dataset['testid']),
      hint: box(hint).width > 0 && box(hint).left >= box(hint.parentElement!).left && box(hint).right <= box(hint.parentElement!).right,
      about: box(about).width > 0 && box(about).right <= innerWidth,
    }
  })
  for (const simple of [false, true]) {
    await setSimple(page, simple)
    for (const width of [1320, 1200, 1100, 1020, 1000, 950, 900]) {
      const now = { simple, ...(await bar(width)), ...(await fit()) }
      expect(now).toMatchObject({ simple, ...free(width), clipped: [], hint: true, about: true })
      // The name may end in "…" sooner than with this computer's own letters. Its beginning stays.
      expect(now.seen, `the name at ${width} with wider letters`).toBeGreaterThan(40)
    }
  }
  await app.close()
})
