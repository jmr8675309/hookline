import { expect, test, type Page } from '@playwright/test'
import { colorAt, PALETTES } from '../src/core/colors'
import type { Product } from '../src/core/types'
import { asked, changeAnswer, countOf, drawn, KTLX, openFake, scanInfo, sendStatus } from './fake'

const FOUR: Product[] = ['REF', 'CLEAN', 'RHO', 'ZDR']
const past = [{ minutesOld: 40, code: 110 }, { minutesOld: 20, code: 150 }, { minutesOld: 1, code: 210 }]
const allDrawn = (page: Page, scan: string) => Promise.all(FOUR.map((product, i) => drawn(page, i, `${scan}|${product}|loop`)))

test('a step of a loop writes the heading of each map once, not once more for every map', async () => {
  const { app, page, errors } = await openFake({
    sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 210 } }, past, view: { panes: 4, products: FOUR },
  }, { waitFor: 'made-KTLX|REF|0' })
  // Both past scans on screen once, so that their pictures are loaded.
  await page.keyboard.press(',')
  await allDrawn(page, 'past-20')
  await page.keyboard.press(',')
  await allDrawn(page, 'past-40')
  // Every heading that is written names its map anew.
  await page.evaluate(() => {
    const counts = window as unknown as { heads: number }
    counts.heads = 0
    const set = Element.prototype.setAttribute
    Element.prototype.setAttribute = function (name: string, value: string) {
      if (name === 'aria-label' && this.classList.contains('pane')) counts.heads++
      set.call(this, name, value)
    }
  })
  await page.keyboard.press('.')
  await allDrawn(page, 'past-20')
  const heads = await page.evaluate(() => (window as unknown as { heads: number }).heads)
  // Four maps, once. Twice when the clock's own turn, every five seconds, falls into it. It was five times.
  expect([4, 8]).toContain(heads)
  expect(errors).toEqual([])
  await app.close()
})

test('a picture that could not be loaded is asked for again as soon as the connection is back', async () => {
  const { app, page } = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 210 } }, answers: { REF: { fails: true } } })
  await expect(page.getByTestId('message-0')).toHaveText('Could not load this picture. Trying again.')
  // It has failed twice, so the page would now wait ten seconds before it asks again.
  await expect.poll(async () => (await asked(app)).filter((a) => a === 'made-KTLX REF tilt 0').length, { timeout: 10_000 }).toBe(2)
  await changeAnswer(app, 'REF', {})
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await page.locator('body[data-drawn="made-KTLX|REF|0"]').waitFor({ timeout: 3000 })
  await app.close()
})

test('About ends with a line for bug reports: the build, the graphics driver, the pixels and how fast the map moves', async () => {
  const { app, page, errors } = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 210 } } }, { waitFor: 'made-KTLX|REF|0' })
  const line = page.getByTestId('about-system')
  await page.getByTestId('about-open').click()
  await expect(line).toHaveText(/^For bug reports: Hookline \d+\.\d+\.\d+ · \w+ \w+ · graphics: \S.* · pixel ratio [\d.]+ · map speed: not measured yet/)
  await expect(page.getByTestId('system-notice')).toBeHidden() // Nothing is wrong with this computer.
  await page.getByTestId('about-close').click()
  // A turn of the wheel zooms over many frames.
  const box = (await page.locator('#map').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await expect(async () => {
    await page.mouse.wheel(0, -400)
    await page.waitForTimeout(600)
    await page.getByTestId('about-open').click()
    const text = await line.innerText()
    await page.getByTestId('about-close').click()
    expect(text).toMatch(/map speed: [\d.]+ frames a second while the map last moved$/)
    expect(Number(/map speed: ([\d.]+)/.exec(text)![1])).toBeGreaterThan(1)
  }).toPass({ timeout: 15_000 })
  expect(errors).toEqual([])
  await app.close()
})

test('a circle that brings the same picture again uploads nothing, and a changed picture is drawn', async () => {
  const { app, page, errors } = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 210 } }, view: { panes: 2, products: ['REF', 'REF'] } }, { waitFor: 'made-KTLX|REF|0' })
  // The same sweep every time it is asked for, as for an angle that the radar has not turned through again.
  await app.evaluate(({ ipcMain }) => {
    const g = globalThis as unknown as { code: number; startMs: number }
    g.code = 150
    g.startMs = Date.now() - 60_000
    ipcMain.removeHandler('radar:product')
    ipcMain.handle('radar:product', (_e, _scanId: string, _tilt: number, product: string) => ({
      picture: {
        sweep: {
          moment: product, elevationDeg: 0.5, startMs: g.startMs, azWidthDeg: 1, azimuthsDeg: Float32Array.from({ length: 360 }, (_, i) => i + 0.5),
          gateCount: 1000, firstGateKm: 2.125, gateKm: 0.25, scale: 2, offset: 66, raw: new Uint16Array(360_000).fill(g.code),
        },
      },
    }))
  })
  const circle = async (id: string) => {
    await sendStatus(app, { site: 'KTLX', scan: { ...scanInfo('KTLX'), id } })
    for (const pane of [0, 1]) await drawn(page, pane, `${id}|REF|0`)
  }
  await circle('made-circle-1')
  // Radar pictures go to the graphics card as whole numbers of 16 bits, which nothing of the base map does.
  await page.evaluate(() => {
    const counts = window as unknown as { uploads: number }
    counts.uploads = 0
    const upload = WebGL2RenderingContext.prototype.texImage2D as (...args: unknown[]) => void
    WebGL2RenderingContext.prototype.texImage2D = function (this: WebGL2RenderingContext, ...args: unknown[]) {
      if (args[2] === this.R16UI) counts.uploads++
      upload.apply(this, args)
    } as typeof WebGL2RenderingContext.prototype.texImage2D
  })
  const uploads = () => page.evaluate(() => (window as unknown as { uploads: number }).uploads)
  await circle('made-circle-2')
  await circle('made-circle-3')
  await page.waitForTimeout(300)
  expect(await uploads()).toBe(0)
  expect(await countOf(app, page, colorAt(PALETTES.REF, (150 - 66) / 2), 0)).toBeGreaterThan(5000)

  // The radar has turned through this angle again: another time, other values.
  await app.evaluate(() => Object.assign(globalThis, { code: 190, startMs: Date.now() - 5000 }))
  await circle('made-circle-4')
  await expect.poll(uploads).toBe(2) // The values and the places of the beams, once for both maps.
  await expect.poll(() => countOf(app, page, colorAt(PALETTES.REF, (190 - 66) / 2), 1)).toBeGreaterThan(5000)
  expect(await countOf(app, page, colorAt(PALETTES.REF, (150 - 66) / 2), 0)).toBe(0)
  expect(errors).toEqual([])
  await app.close()
})
