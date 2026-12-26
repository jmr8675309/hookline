import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { KTLX, openFake } from './fake'
import { freshProfile, launch } from './launch'

const NOTICE = 'Experimental. Not for safety decisions. Follow official NWS warnings.'

test('the first launch shows the whole disclaimer until "I understand" is pressed, once', async () => {
  const profile = await freshProfile({ firstLaunch: true })
  const first = await launch(profile)
  const dialog = first.page.getByRole('dialog', { name: 'Before you start' })
  // Up to the second heading. What follows is about how Hookline was made, and is not on this screen.
  const written = (await readFile(join(import.meta.dirname, '../DISCLAIMER.md'), 'utf8')).split(/^#.*$/m)[1]!.trim()
  await expect(dialog.locator('p')).toHaveText(written)
  expect(written).toMatch(/^This software is experimental .* or from any decision based on it\.$/)
  for (let i = 0; i < 3; i++) await first.page.keyboard.press('Escape')
  await first.page.mouse.click(5, 5)
  await expect(dialog).toBeVisible()
  await first.page.reload()
  await expect(dialog).toBeVisible()
  await first.page.getByRole('button', { name: 'I understand' }).click()
  await expect(dialog).toBeHidden()
  // Choosing a radar must not make it forget.
  await first.page.evaluate(() => window.hookline.selectSite('KTLX'))
  expect(first.errors).toEqual([])
  await first.app.close()

  const second = await launch(profile)
  await expect(second.page.getByTestId('site-id')).toHaveText('KTLX')
  await expect(second.page.getByRole('dialog')).toHaveCount(0)
  await second.app.close()
})

test('the map always says that it is experimental, clear of everything else', async () => {
  const { app, page } = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 210 } } }, { waitFor: 'made-KTLX|REF|0' })
  for (const [width, height] of [[1600, 900], [1440, 900], [1100, 700], [900, 600]] as const) {
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setSize(...size), [width, height] as [number, number])
    await page.waitForTimeout(300)
    for (const panel of [null, 'storms-open', 'alerts-open']) {
      if (panel) await page.getByTestId(panel).click()
      const notice = page.getByTestId('experimental')
      await expect(notice).toHaveText(NOTICE)
      const a = (await notice.boundingBox())!
      for (const other of ['.legend', '.maplibregl-ctrl-attrib', '.panel:not([hidden])', '#tilts', '#card']) {
        const b = await page.locator(other).first().boundingBox({ timeout: 300 }).catch(() => null)
        if (b) expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, `${other} at ${width} with ${panel}`).toBe(true)
      }
    }
    await page.getByTestId('alerts-open').click()
    await page.getByTestId('about-open').click()
    const about = (await page.locator('#about').boundingBox())!
    expect(about.y).toBeGreaterThanOrEqual(0)
    expect(about.y + about.height, `About at ${width}`).toBeLessThanOrEqual((await page.locator('#status').boundingBox())!.y)
    // Nor is anything dimmed there.
    const shade = await page.locator('#about').evaluate((e) => innerHeight - parseFloat(getComputedStyle(e, '::backdrop').bottom))
    expect(shade, `Shade at ${width}`).toBeLessThanOrEqual((await page.locator('#status').boundingBox())!.y)
    await expect(page.getByTestId('experimental')).toBeInViewport({ ratio: 1 })
    await page.getByTestId('about-close').scrollIntoViewIfNeeded()
    await page.getByTestId('about-close').click()
  }
  await app.close()
})
