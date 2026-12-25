import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { KTLX, openFake, tiltTo, type FakeFeed } from './fake'
import { freshProfile } from './launch'

/** 50 dBZ everywhere, at two tilts: 0.5 and 1.5 degrees. */
const feed: FakeFeed = { sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 166 } }, view: { simple: false } }

test('what was set is there again after the app was closed at once and opened again', async () => {
  const profile = await freshProfile()
  const first = await openFake(feed, { waitFor: 'made-KTLX|REF|0', profile })
  const { page } = first
  // As on a first start.
  await expect(page.getByTestId('loop-length')).toHaveValue('10')
  await expect(page.getByTestId('loop-speed')).toHaveValue('6')

  await page.getByTestId('loop-length').selectOption('40')
  await page.getByTestId('loop-speed').selectOption('12')
  await page.getByTestId('alerts-open').click()
  await page.getByTestId('kind-flood').check()
  await page.getByTestId('kind-severe').uncheck()
  await page.getByTestId('storms-open').click()
  await page.getByTestId('part-weak').check()
  await page.getByTestId('part-hail').uncheck()
  await tiltTo(page, 1)
  expect(first.errors).toEqual([])
  await first.app.close() // At once: the last changes are still on their way to the disk.

  const { kept } = JSON.parse(await readFile(join(profile, 'settings.json'), 'utf8')) as { kept: object }
  expect(kept).toMatchObject({
    loopScans: 40, loopPerSecond: 12, hiddenKinds: ['severe'], stormParts: ['tracks', 'weak', 'rotation'], tilt: { elevationDeg: 1.5, far: false },
  })

  // The picture of the higher tilt is the first one that is asked for.
  const second = await openFake(feed, { waitFor: 'made-KTLX|REF|1', profile })
  const again = second.page
  await expect(again.getByTestId('tilt-open')).toHaveText('Tilt 1.5°')
  await expect(again.getByTestId('loop-length')).toHaveValue('40')
  await expect(again.getByTestId('loop-speed')).toHaveValue('12')
  await again.getByTestId('alerts-open').click()
  await expect(again.getByTestId('kind-flood')).toBeChecked()
  await expect(again.getByTestId('kind-severe')).not.toBeChecked()
  await expect(again.getByTestId('kind-tornado')).toBeChecked()
  await again.getByTestId('storms-open').click()
  await expect(again.getByTestId('part-weak')).toBeChecked()
  await expect(again.getByTestId('part-hail')).not.toBeChecked()
  await expect(again.getByTestId('part-tracks')).toBeChecked()
  expect(second.errors).toEqual([])
  await second.app.close()
})
