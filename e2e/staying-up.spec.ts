import { expect, test } from '@playwright/test'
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
