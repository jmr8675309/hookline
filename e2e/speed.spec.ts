import { expect, test, type Page } from '@playwright/test'
import type { Product } from '../src/core/types'
import { asked, changeAnswer, drawn, KTLX, openFake } from './fake'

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
