import { expect, test, type Page } from '@playwright/test'
import { colorAt, PALETTES } from '../src/core/colors'
import type { Product } from '../src/core/types'
import { MAP_CANVAS_LIMIT } from '../src/core/system'
import { asked, changeAnswer, countOf, drawn, KTLX, openFake, scanInfo, sendStatus, setSize } from './fake'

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

test('About ends with a line for bug reports: the build, the computer, what draws, the screen, the map, the power and how fast the map moves', async () => {
  const { app, page, errors } = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 210 } } }, { waitFor: 'made-KTLX|REF|0' })
  const line = page.getByTestId('about-system')
  await page.getByTestId('about-open').click()
  // Heat is only told on a Mac, and a screen need not give its rate.
  await expect(line).toHaveText(new RegExp([
    /^For bug reports: Hookline \d+\.\d+\.\d+/, /\w+ [\w.+-]+ \w+, \S.*/, /graphics: \S.*/, /Chromium: \S.*; graphics process crashed 0 times/,
    /screen: scale [\d.]+(, [\d.]+ Hz)?/, /map: 1 map of \d+ x \d+ pixels, at pixel ratio [\d.]+/, /power: (on battery|not on battery|battery not known)(, heat \w+)?/, /map speed: not measured yet \(move the map, then open this again\)$/,
  ].map((part) => part.source).join(' · ')))
  // The size is that of the map's own canvas.
  const canvas = await page.evaluate(() => {
    const { width, height } = document.querySelector<HTMLCanvasElement>('#view canvas')!
    return `1 map of ${width} x ${height} pixels`
  })
  await expect(line).toContainText(canvas)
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
    // Whether the page had a long frame in this move depends on the computer. The next test makes both happen.
    const speed = /map speed: ([\d.]+) frames a second while the map last moved \((\d+) pictures in ([\d.]+) seconds, (no frame of the page of 50 ms or more|page drew and ran scripts for [\d.]+ ms .*in its \d+ frames? of 50 ms or more)\)$/.exec(text)
    expect(speed, text).not.toBeNull()
    const [rate, pictures, seconds] = speed!.slice(1, 4).map(Number) as [number, number, number]
    expect(rate).toBeGreaterThan(1)
    expect(pictures).toBeGreaterThan(2)
    expect(seconds).toBeGreaterThan(0)
  }).toPass({ timeout: 15_000 })
  expect(errors).toEqual([])
  await app.close()
})

test('the line for bug reports tells a map whose pictures come late from one whose page is at work', async () => {
  const { app, page, errors } = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 210 } } }, { waitFor: 'made-KTLX|REF|0' })
  const box = (await page.locator('#map').boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  /** Drags the map to and fro, then reads what the line says of that move. */
  const speedOfDrag = async () => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    for (let i = 1; i <= 12; i++) {
      await page.mouse.move(x + (i % 2 ? 60 : -60), y + i)
      await page.waitForTimeout(50)
    }
    await page.mouse.up()
    await page.waitForTimeout(600)
    await page.getByTestId('about-open').click()
    const text = await page.getByTestId('about-system').innerText()
    await page.getByTestId('about-close').click()
    const speed = /map speed: ([\d.]+) frames a second while the map last moved \(\d+ pictures in [\d.]+ seconds, page drew and ran scripts for ([\d.]+) ms on average and ([\d.]+) ms at most in its (\d+) frames of 50 ms or more\)$/.exec(text)
    expect(speed, text).not.toBeNull()
    const [rate, workMs, longestMs, frames] = speed!.slice(1).map(Number) as [number, number, number, number]
    return { rate, workMs, longestMs, frames }
  }
  // The test window is drawn off the screen, where Electron can say how often a picture is asked for. Five times a
  // second, the page waits for most of every frame, as it does when the graphics are behind.
  const framesASecond = (rate: number) => app.evaluate(({ BrowserWindow }, to) => BrowserWindow.getAllWindows()[0]!.webContents.setFrameRate(to), rate)
  await framesASecond(5)
  await expect(async () => {
    const late = await speedOfDrag()
    expect(late.rate).toBeLessThan(8)
    expect(late.frames).toBeGreaterThan(5)
    // Each frame took 200 ms, and the page worked for a small part of it. The wait is not counted as its work.
    expect(late.longestMs).toBeLessThan(50)
    expect(late.workMs).toBeLessThanOrEqual(late.longestMs)
  }).toPass({ timeout: 20_000 })

  // Now pictures are asked for as often as a screen does, and the page itself takes 120 ms over each.
  await framesASecond(60)
  await page.evaluate(() => {
    const spin = () => {
      const until = performance.now() + 120
      while (performance.now() < until);
      requestAnimationFrame(spin)
    }
    requestAnimationFrame(spin)
  })
  await expect(async () => {
    const working = await speedOfDrag()
    expect(working.rate).toBeLessThan(9)
    expect(working.frames).toBeGreaterThan(5)
    expect(working.workMs).toBeGreaterThanOrEqual(120)
    expect(working.longestMs).toBeGreaterThanOrEqual(working.workMs)
    // The page cannot have worked on a frame for much longer than a frame took.
    expect(working.workMs).toBeLessThan(1000 / working.rate + 20)
  }).toPass({ timeout: 20_000 })
  expect(errors).toEqual([])
  await app.close()
})

test('the line for bug reports gives the size of one map when there are several', async () => {
  const { app, page, errors } = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 210 } }, view: { panes: 4, products: FOUR } }, { waitFor: 'made-KTLX|REF|0' })
  await page.getByTestId('about-open').click()
  const one = await page.evaluate(() => {
    const pane = document.querySelector<HTMLElement>('[data-testid="pane-0"]')!
    return { width: Math.round(pane.clientWidth * devicePixelRatio), height: Math.round(pane.clientHeight * devicePixelRatio), ratio: devicePixelRatio }
  })
  await expect(page.getByTestId('about-system')).toContainText(` · map: 4 maps of ${one.width} x ${one.height} pixels each, at pixel ratio ${one.ratio} · `)
  expect(errors).toEqual([])
  await app.close()
})

test('one map across a very wide window stops at the largest canvas, and the line for bug reports says so', async () => {
  const { app, page, errors } = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 210 } } }, { waitFor: 'made-KTLX|REF|0' })
  // Wider than the largest canvas, as a 5K screen is in device pixels. The test window has one pixel for each point.
  await setSize(app, MAP_CANVAS_LIMIT + 104, 800)
  const canvas = () => page.evaluate(() => {
    const drawn = document.querySelector<HTMLCanvasElement>('#view canvas')!
    return { width: drawn.width, height: drawn.height, shown: drawn.clientWidth, box: document.querySelector<HTMLElement>('#view')!.clientWidth, ratio: devicePixelRatio }
  })
  await expect.poll(async () => (await canvas()).box).toBeGreaterThan(MAP_CANVAS_LIMIT)
  await expect.poll(async () => (await canvas()).width).toBe(MAP_CANVAS_LIMIT)
  const { width, height, shown, box, ratio } = await canvas()
  expect(ratio).toBe(1)
  // Fewer pixels, stretched over the whole map.
  expect(shown).toBe(box)
  await page.getByTestId('about-open').click()
  const drawnAt = String(Math.round((MAP_CANVAS_LIMIT / box) * 100) / 100)
  expect(Number(drawnAt)).toBeLessThan(1)
  await expect(page.getByTestId('about-system')).toContainText(` · map: 1 map of ${width} x ${height} pixels, drawn at ${drawnAt} of pixel ratio 1 · `)
  expect(errors).toEqual([])
  await app.close()
})

test('the color bar is drawn again in the pixels of the screen when only the screen\'s pixel ratio changes', async () => {
  const { app, page, errors } = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 210 } } }, { waitFor: 'made-KTLX|REF|0' })
  const bar = () => page.getByTestId('legend-bar').evaluate((drawn: HTMLCanvasElement) => {
    // The bar is drawn column by column, so its last column is only colored when all of it was drawn at this size.
    const last = drawn.getContext('2d')!.getImageData(drawn.width - 1, 0, 1, 1).data
    return { width: drawn.width, height: drawn.height, wide: drawn.clientWidth, high: drawn.clientHeight, ratio: devicePixelRatio, colored: last[3]! > 0 }
  })
  const start = await bar()
  expect(start).toMatchObject({ width: start.wide * start.ratio, height: start.high * start.ratio, colored: true })
  // As a window that goes to a screen with more pixels for each point: the bar keeps its width in CSS pixels, and no
  // new picture comes. Zooming the page does the same to the bar, and unlike a made-up screen it changes the real pixels.
  const zoom = (factor: number) => app.evaluate(({ BrowserWindow }, to) => BrowserWindow.getAllWindows()[0]!.webContents.setZoomFactor(to), factor)
  await zoom(1.5)
  await expect.poll(bar).toEqual({ ...start, width: Math.round(start.wide * 1.5), height: Math.round(start.high * 1.5), ratio: 1.5 })
  await zoom(1)
  await expect.poll(bar).toEqual(start)
  expect(errors).toEqual([])
  await app.close()
})

test('the main process is asked again each time About opens, and tells nothing that names the user or the computer', async () => {
  const { app, page, errors } = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 210 } } }, { waitFor: 'made-KTLX|REF|0' })
  const info = await page.evaluate(() => window.hookline.systemInfo())
  // Chromium's own words, whatever they are on this computer. It must name these parts: a name that Chromium has dropped would read `not known`.
  for (const part of ['webgl', 'compositing', 'raster', 'canvas2d'] as const) expect(info.gpu![part], part).toMatch(/^[a-z_]+$/)
  expect(info.gpuCrashes).toBe(0)
  expect(info.os).toMatch(/^\d+\.\d+/)
  expect(info.screen!.scale).toBeGreaterThan(0)
  expect(typeof info.onBattery).toBe('boolean')
  expect(info.heat === null).toBe(info.platform !== 'darwin')

  const line = page.getByTestId('about-system')
  await page.getByTestId('about-open').click()
  await expect(line).toContainText('graphics process crashed 0 times')
  await page.getByTestId('about-close').click()
  // As Electron tells it when the process that draws for Chromium has crashed. Leaving in an orderly way is no crash.
  await app.evaluate(({ app }) => {
    app.emit('child-process-gone', {}, { type: 'GPU', reason: 'clean-exit', exitCode: 0 })
    app.emit('child-process-gone', {}, { type: 'GPU', reason: 'crashed', exitCode: 1 })
    app.emit('child-process-gone', {}, { type: 'Utility', reason: 'crashed', exitCode: 1 })
  })
  await page.getByTestId('about-open').click()
  await expect(line).toContainText('graphics process crashed 1 time ·')

  const own = await app.evaluate(() => {
    const os = process.getBuiltinModule('node:os')
    return [os.hostname(), os.userInfo().username, os.homedir()]
  })
  const told = `${JSON.stringify(await page.evaluate(() => window.hookline.systemInfo()))} ${await line.innerText()}`.toLowerCase()
  for (const name of own) if (name.length > 3) expect(told).not.toContain(name.toLowerCase())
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
