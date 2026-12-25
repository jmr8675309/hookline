import { _electron, expect, test } from '@playwright/test'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { freshProfile, launch } from './launch'

// On the real main process, which e2e/fake.ts replaces in most other tests.

test('when the connection is back, the radar is looked for at once and not when its wait is over', async () => {
  const { app, page } = await launch(await freshProfile())
  await app.evaluate(() => {
    const g = globalThis as any
    g.lists = 0
    g.fetch = async (address: URL | string) => {
      if (new URL(address).hostname === 'unidata-nexrad-level2.s3.amazonaws.com') g.lists++
      throw new TypeError('fetch failed')
    }
  })
  await page.evaluate(() => (window as any).hookline.selectSite('KTLX'))
  await expect.poll(() => app.evaluate(() => (globalThis as any).lists)).toBeGreaterThan(0)
  await page.waitForTimeout(500) // The check has failed by now, and the next one is half a minute away.
  const before = await app.evaluate(() => (globalThis as any).lists)
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await expect.poll(() => app.evaluate(() => (globalThis as any).lists), { timeout: 5000 }).toBeGreaterThan(before)
  await app.close()
})

test('a computer that draws the map without its graphics card is told so, and can put the notice away', async () => {
  // SwiftShader is the browser's own drawing by processor. Without the second switch it refuses to draw a map at all.
  const app = await _electron.launch({
    args: ['.', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    env: { ...process.env, HOOKLINE_USER_DATA: await freshProfile(), HOOKLINE_HIDDEN: '1' } as Record<string, string>,
  })
  const page = await app.firstWindow()
  await page.locator('body[data-ready="true"]').waitFor()
  // As on a dense screen, where each point has four pixels.
  const debug = await page.context().newCDPSession(page)
  await debug.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: 2, mobile: false })
  await page.reload()
  await page.locator('body[data-ready="true"]').waitFor()
  const notice = page.getByTestId('system-notice')
  await expect(notice).toContainText('This computer is drawing the map without its graphics card')
  await expect(notice).not.toContainText('Intel version')
  await page.getByTestId('about-open').click()
  await expect(page.getByTestId('about-system')).toContainText(/graphics: .*SwiftShader.* \(no graphics card in use\)/)
  // On a dense screen the map is drawn with a quarter of the pixels, and the notice says so.
  await expect(page.getByTestId('about-system')).toContainText(/ · map: 1 map of \d+ x \d+ pixels, drawn at 1 of pixel ratio 2 · /)
  await expect(notice).toContainText('less sharp')
  expect(await page.evaluate(() => document.querySelector<HTMLCanvasElement>('.maplibregl-canvas')!.width / document.querySelector<HTMLElement>('#view')!.clientWidth)).toBe(1)
  await page.getByTestId('about-close').click()
  await page.getByTestId('system-notice-hide').click()
  await expect(notice).toBeHidden()
  await app.close()
})

test('the map follows the screen when only its pixel ratio changes, as when the window goes to another screen', async () => {
  const { app, page, errors } = await launch(await freshProfile())
  const canvas = () => page.evaluate(() => {
    const drawn = document.querySelector<HTMLCanvasElement>('.maplibregl-canvas')!
    const view = document.querySelector<HTMLElement>('#view')!
    return { width: drawn.width, height: drawn.height, wide: view.clientWidth, high: view.clientHeight, ratio: devicePixelRatio }
  })
  const start = await canvas()
  expect(start).toMatchObject({ width: start.wide * start.ratio, height: start.high * start.ratio })
  // A window keeps its size in points when it goes to a screen with more pixels for each point: nothing is resized.
  const debug = await page.context().newCDPSession(page)
  // Chromium tells a page of a made-up screen only when one begins or ends, not when one follows another. So each ends first.
  const screenOf = (deviceScaleFactor: number) => deviceScaleFactor === start.ratio
    ? debug.send('Emulation.clearDeviceMetricsOverride')
    : debug.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor, mobile: false })
  // To a dense screen and back, more than once: every change has to be heard, not only the first.
  for (const ratio of [2, start.ratio, 1.5, start.ratio, 2]) {
    await screenOf(ratio)
    await expect.poll(canvas).toEqual({ width: Math.round(start.wide * ratio), height: Math.round(start.high * ratio), wide: start.wide, high: start.high, ratio })
  }
  // The line for bug reports goes by what is drawn now.
  await page.getByTestId('about-open').click()
  await expect(page.getByTestId('about-system')).toContainText(` · map: 1 map of ${start.wide * 2} x ${start.high * 2} pixels, at pixel ratio 2 · `)
  expect(errors).toEqual([])
  await app.close()
})

test('About says how much room the saved scans take, and its button removes them and nothing else', async () => {
  const profile = await freshProfile()
  const folder = join(profile, 'scans')
  await mkdir(folder)
  // One scan as Hookline saves it, and two files that are not its own.
  const key = '2026/12/24/KTLX/KTLX20261224_113700_V06'
  const scan = Buffer.alloc(2_400_000, 7)
  const own = join(folder, 'KTLX20261224_113700_V06.scan')
  await writeFile(own, Buffer.concat([Buffer.from(`hookline-level2-cache 1 ${Date.now()} ${scan.length} ${createHash('sha256').update(scan).digest('hex')} ${key}\n`), scan]))
  const foreign = [join(folder, 'KTLX20261224_100000_V06.scan'), join(folder, 'notes.txt')]
  for (const file of foreign) await writeFile(file, 'not from Hookline')

  const { app, page, errors } = await launch(profile)
  const [line, button] = [page.getByTestId('about-scans'), page.getByTestId('scans-clear')]
  await page.getByTestId('about-open').click()
  await expect(line).toHaveText('Saved right now: 2 MB in 1 scan.')
  await expect(page.locator('#about')).toContainText('It keeps 500 MB at most, and removes the scans that it saved more than two days ago. It can only remove them while it is open.')
  await button.click()
  await expect(line).toHaveText('Removed 2 MB.')
  await expect(button).toBeDisabled()
  expect(existsSync(own)).toBe(false)
  for (const file of foreign) expect(await readFile(file, 'utf8')).toBe('not from Hookline')
  expect(existsSync(join(profile, 'settings.json'))).toBe(true)
  // The next time it is opened there is nothing to remove.
  await page.getByTestId('about-close').click()
  await page.getByTestId('about-open').click()
  await expect(line).toHaveText('Nothing is saved right now.')
  await expect(button).toBeDisabled()
  expect(errors).toEqual([])
  await app.close()
})

test('scans saved more than two days ago are removed when Hookline starts, and again before About counts them', async () => {
  const profile = await freshProfile()
  const folder = join(profile, 'scans')
  await mkdir(folder)
  /** A scan as Hookline saves it, saved so many days ago. */
  const plant = async (hhmmss: string, daysAgo: number): Promise<string> => {
    const name = `KTLX20261224_${hhmmss}_V06`
    const scan = Buffer.alloc(1_200_000, 7)
    const savedMs = Date.now() - daysAgo * 86_400_000
    const path = join(folder, `${name}.scan`)
    await writeFile(path, Buffer.concat([Buffer.from(`hookline-level2-cache 1 ${savedMs} ${scan.length} ${createHash('sha256').update(scan).digest('hex')} 2026/12/24/KTLX/${name}\n`), scan]))
    return path
  }
  const fresh = await plant('113700', 1)
  const old = await plant('100000', 3)
  const foreign = join(folder, 'KTLX20261224_090000_V06.scan')
  await writeFile(foreign, 'not from Hookline')

  const { app, page, errors } = await launch(profile)
  // No scan is being saved, and About has not been opened.
  await expect.poll(() => existsSync(old)).toBe(false)
  expect(existsSync(fresh)).toBe(true)
  // As a scan that turns two days old while Hookline stays open and saves nothing.
  const late = await plant('101000', 3)
  await page.getByTestId('about-open').click()
  await expect(page.getByTestId('about-scans')).toHaveText('Saved right now: 1 MB in 1 scan.')
  expect(existsSync(late)).toBe(false)
  expect(existsSync(fresh)).toBe(true)
  expect(await readFile(foreign, 'utf8')).toBe('not from Hookline')
  expect(errors).toEqual([])
  await app.close()
})
