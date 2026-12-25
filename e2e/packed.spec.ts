import { _electron, expect, test } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { HooklineApi, ScanInfo } from '../src/shared/api'
import { freshProfile } from './launch'

// Opens the finished app, not the code, on live data. HOOKLINE_APP is the path of its program file.
test('the finished app opens and draws live radar', async () => {
  const executablePath = process.env['HOOKLINE_APP']
  test.skip(!executablePath, 'Only for a finished app')
  test.setTimeout(150_000)
  // For a computer without a graphics card: everything up to the drawing is checked.
  const noGraphics = !!process.env['HOOKLINE_NO_GRAPHICS']
  const profile = await freshProfile()
  await writeFile(join(profile, 'settings.json'), JSON.stringify({ disclaimerAccepted: true, lastSite: 'KMHX', view: { simple: false, lightning: true, panes: 4, products: ['REF', 'CLEAN', 'CLASS', 'TOPS'], satellite: 'IR' } }))
  const app = await _electron.launch({ executablePath: executablePath!, cwd: profile, args: [`--user-data-dir=${profile}`, ...(noGraphics ? ['--disable-gpu', '--disable-software-rasterizer'] : [])], env: { ...process.env, HOOKLINE_HIDDEN: '1' } as Record<string, string> })
  const page = await app.firstWindow()
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  if (noGraphics) {
    await expect(page.locator('#notices')).toContainText('This computer cannot draw the map')
    const read = await page.evaluate(async () => {
      const api = (window as unknown as { hookline: HooklineApi }).hookline
      const scan = new Promise<ScanInfo>((resolve) => api.onStatus((s) => s.site === 'KMHX' && s.scan && resolve(s.scan)))
      await api.selectSite('KMHX')
      const { id, startMs, tilts } = await scan
      const sky = await api.getSatellite('KMHX', 'IR', null)
      return { ageMin: (Date.now() - startMs) / 60_000, tilts: tilts.length, radar: await api.getProduct(id, 0, 'REF').then((a) => !!a && 'picture' in a), satellite: Object.keys(sky ?? {}) }
    })
    console.log(JSON.stringify(read))
    expect(read.radar).toBe(true)
    expect(read.tilts).toBeGreaterThan(0)
    expect(read.ageMin).toBeLessThan(60)
    expect(await app.evaluate(({ app }) => app.isPackaged)).toBe(true)
    await app.close()
    return
  }
  await expect(page.getByTestId('pane-0')).toHaveAttribute('data-drawn', /KMHX.*\|REF\|/, { timeout: 90_000 })
  await expect(page.getByTestId('heading-0')).toContainText('over infrared', { timeout: 40_000 })
  await page.waitForTimeout(5000)
  await page.screenshot({ path: 'test-results/finished-app.png' })
  expect(await app.evaluate(({ app }) => app.isPackaged)).toBe(true)
  expect(errors).toEqual([])
  await app.close()
})
