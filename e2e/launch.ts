import { _electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** As on a computer where the disclaimer was read before, unless `firstLaunch` is set. */
export async function freshProfile({ firstLaunch = false } = {}): Promise<string> {
  const folder = await mkdtemp(join(process.env['HOOKLINE_E2E_PROFILES'] ?? tmpdir(), 'profile-'))
  if (!firstLaunch) await writeFile(join(folder, 'settings.json'), '{"disclaimerAccepted":true}')
  return folder
}

export async function launch(profile: string): Promise<{ app: ElectronApplication; page: Page; errors: string[] }> {
  const app = await _electron.launch({ args: ['.'], env: { ...process.env, HOOKLINE_USER_DATA: profile, HOOKLINE_HIDDEN: '1' } as Record<string, string> })
  const page = await app.firstWindow()
  const errors: string[] = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await page.locator('body[data-ready="true"]').waitFor()
  return { app, page, errors }
}

/** Pixel position of a point on a north-up web mercator map. */
export function pixelOf(lon: number, lat: number, view: { center: [number, number]; zoom: number }, w: number, h: number) {
  const world = 512 * 2 ** view.zoom
  const x = (l: number) => ((l + 180) / 360) * world
  const y = (p: number) => ((1 - Math.asinh(Math.tan((p * Math.PI) / 180)) / Math.PI) / 2) * world
  return { x: w / 2 + x(lon) - x(view.center[0]), y: h / 2 + y(lat) - y(view.center[1]) }
}
