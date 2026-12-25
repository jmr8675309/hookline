import { _electron, expect, test } from '@playwright/test'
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
  await expect(page.getByTestId('about-system')).toContainText('pixel ratio 2, map drawn at 1 ·')
  await expect(notice).toContainText('less sharp')
  expect(await page.evaluate(() => document.querySelector<HTMLCanvasElement>('.maplibregl-canvas')!.width / document.querySelector<HTMLElement>('#view')!.clientWidth)).toBe(1)
  await page.getByTestId('about-close').click()
  await page.getByTestId('system-notice-hide').click()
  await expect(notice).toBeHidden()
  await app.close()
})
