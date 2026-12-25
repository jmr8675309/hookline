import { expect, test, type ElectronApplication } from '@playwright/test'
import electronPath from 'electron'
import { spawn } from 'node:child_process'
import { HOME_VIEW } from '../src/shared/view'
import { colorAt, PALETTES } from '../src/core/colors'
import { countOf, KTLX, openFake, setPanes, setSimple } from './fake'
import { freshProfile, launch, pixelOf } from './launch'

const HOT = colorAt(PALETTES.REF, 72)
const feed = () => ({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 210 } } })

test('opens a map, selects a clicked site, and reopens it next time', async () => {
  const profile = await freshProfile()
  const first = await launch(profile)
  await expect(first.page.locator('.maplibregl-ctrl-attrib')).toContainText('OpenStreetMap')
  // The base map's terms need this credit to be readable.
  const contrast = await first.page.locator('.maplibregl-ctrl-attrib').evaluate((node) => {
    const light = (css: string) => {
      const [r = 0, g = 0, b = 0] = css.match(/[\d.]+/g)!.map(Number).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r + 0.7152 * g + 0.0722 * b
    }
    const pair = [light(getComputedStyle(node.querySelector('a')!).color), light(getComputedStyle(node).backgroundColor)].sort((a, b) => b - a)
    return (pair[0]! + 0.05) / (pair[1]! + 0.05)
  })
  expect(contrast).toBeGreaterThan(4.5)
  const box = (await first.page.locator('#map').boundingBox())!
  const at = pixelOf(-97.27775, 35.33305, HOME_VIEW, box.width, box.height)
  await first.page.mouse.click(box.x + at.x, box.y + at.y)
  await expect(first.page.getByTestId('site-id')).toHaveText('KTLX')
  await expect(first.page.getByTestId('site-name')).toHaveText('Norman')
  expect(first.errors).toEqual([])
  await first.app.close()

  const second = await launch(profile)
  await expect(second.page.getByTestId('site-id')).toHaveText('KTLX')
  await second.app.close()
})

test('a first start says in the middle of the map how to choose a radar, until one is chosen', async () => {
  const { app, page, errors } = await openFake({ sites: [KTLX], last: null, scans: { KTLX: { code: 210 } }, view: null })
  const said = 'Click a circle to choose a radar.'
  const message = page.getByTestId('message-0')
  await expect(message).toBeVisible()
  await expect(message).toHaveText(said)
  const [box, words] = [(await page.locator('#map').boundingBox())!, (await message.boundingBox())!]
  expect(Math.abs(words.x + words.width / 2 - (box.x + box.width / 2))).toBeLessThan(2)
  expect(Math.abs(words.y + words.height / 2 - (box.y + box.height / 2))).toBeLessThan(2)
  // The same in the full view, and on every one of several maps.
  await setSimple(page, false)
  await setPanes(page, 2)
  await expect(page.getByTestId('message-0')).toHaveText(said)
  await expect(page.getByTestId('message-1')).toHaveText(said)
  await setPanes(page, 1)
  await expect(message).toHaveText(said)
  const at = pixelOf(KTLX.lon, KTLX.lat, HOME_VIEW, box.width, box.height)
  await page.mouse.click(box.x + at.x, box.y + at.y) // The sentence does not take the click.
  await expect(page.getByTestId('site-id')).toHaveText('KTLX')
  await page.locator('body[data-drawn="made-KTLX|REF|0"]').waitFor()
  await expect(message).toBeHidden()
  expect(errors).toEqual([])
  await app.close()
})

// Each layer is checked by itself, so that removing any one of them fails a test.
test.describe('the page is locked down', () => {
  test('sandboxed, isolated and without Node', async () => {
    const { app, page } = await launch(await freshProfile())
    const prefs = await app.evaluate(({ BrowserWindow }) => {
      const p = (BrowserWindow.getAllWindows()[0]!.webContents as any).getLastWebPreferences()
      return { sandbox: p.sandbox, contextIsolation: p.contextIsolation, nodeIntegration: p.nodeIntegration, webSecurity: p.webSecurity }
    })
    expect(prefs).toEqual({ sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true })
    expect(await page.evaluate(() => [typeof (globalThis as any).require, typeof (globalThis as any).process])).toEqual(['undefined', 'undefined'])
    await app.close()
  })

  test('its content policy refuses scripts, frames and other hosts', async () => {
    const { app, page } = await launch(await freshProfile())
    const policy = await page.evaluate(() => fetch('app://hookline/index.html').then((r) => r.headers.get('content-security-policy')))
    for (const part of ["default-src 'none'", "script-src 'self'", "frame-ancestors 'none'", "form-action 'none'", "base-uri 'none'"]) expect(policy).toContain(part)
    expect(policy).not.toMatch(/unsafe|\*/)
    const { [0]: images } = /img-src [^;]*/.exec(policy!)!
    expect(images).toBe("img-src 'self' data: blob: https://tiles.openfreemap.org")
    expect(/connect-src [^;]*/.exec(policy!)![0]).toBe("connect-src 'self' https://tiles.openfreemap.org")
    const broken = await page.evaluate(async () => {
      const seen: string[] = []
      document.addEventListener('securitypolicyviolation', (e) => seen.push(e.effectiveDirective))
      await fetch('https://api.weather.gov/').catch(() => {}) // This host would allow any page to read it.
      const script = document.createElement('script')
      script.textContent = 'globalThis.injected = true'
      document.body.append(script)
      await new Promise((done) => setTimeout(done, 300))
      return { seen, injected: (globalThis as any).injected }
    })
    expect(broken.seen).toEqual(expect.arrayContaining(['connect-src', 'script-src-elem']))
    expect(broken.injected).toBeUndefined()
    await app.close()
  })

  test('requests to other hosts are blocked even without the content policy', async () => {
    const { app } = await launch(await freshProfile())
    const results = await app.evaluate(async ({ net }) => {
      const load = (url: string) => net.fetch(url).then((r) => `HTTP ${r.status}`, (e: Error) => e.message)
      return Promise.all([
        'https://api.weather.gov/', 'http://tiles.openfreemap.org/styles/dark',
        'https://tiles.openfreemap.org.example.com/', 'https://tiles.openfreemap.org/styles/dark',
      ].map(load))
    })
    await app.close()
    expect(results.slice(0, 3)).toEqual(Array(3).fill('net::ERR_BLOCKED_BY_CLIENT'))
    expect(results[3]).toBe('HTTP 200')
  })

  test('it gets no permissions', async () => {
    const { app, page } = await launch(await freshProfile())
    expect(await page.evaluate(() => Notification.requestPermission())).toBe('denied')
    await app.close()
  })

  test('it cannot navigate away, and only known links open in the browser', async () => {
    const { app, page } = await launch(await freshProfile())
    await app.evaluate(({ shell }) => {
      ;(globalThis as any).opened = []
      shell.openExternal = async (url: string) => void (globalThis as any).opened.push(url)
    })
    const home = page.url()
    await page.evaluate(() => {
      for (const url of ['https://www.openstreetmap.org/copyright', 'https://example.com/', 'http://www.openstreetmap.org/', 'file:///C:/Windows/notepad.exe']) window.open(url)
      location.href = 'https://www.openstreetmap.org/'
    })
    await page.waitForTimeout(700)
    expect(page.url()).toBe(home)
    expect(await app.evaluate(() => (globalThis as any).opened)).toEqual(['https://www.openstreetmap.org/copyright'])
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
    await app.close()
  })

  test('the main process refuses bad input, paths outside the app, and other pages', async () => {
    const { app, page } = await launch(await freshProfile())
    const bad = await page.evaluate(async () => {
      const { hookline } = window as any
      const calls = [
        () => hookline.selectSite('../../x'), () => hookline.selectSite(['KTLX']),
        () => hookline.getProduct(5, 0, 'REF'), () => hookline.getProduct('x', 0.5, 'REF'), () => hookline.getProduct('x', 0, '__proto__'), () => hookline.getProduct('x', 0, 'SRV'),
        () => hookline.saveView({ simple: 'yes' }), () => hookline.saveView(null),
      ]
      return Promise.all(calls.map((call) => call().then(() => 'accepted', () => 'refused')))
    })
    expect(bad).toEqual(Array(8).fill('refused'))
    expect(await page.evaluate(() => fetch('app://hookline/..%2f..%2fpackage.json').then((r) => r.status))).toBe(404)
    // The same bridge, loaded into a page that is not ours.
    const stranger = await app.evaluate(async ({ app, BrowserWindow }) => {
      const preload = `${app.getAppPath()}/out/preload/index.cjs`
      const win = new BrowserWindow({ show: false, webPreferences: { preload, contextIsolation: true, sandbox: true } })
      await win.loadURL('data:text/html,<p>stranger</p>')
      return win.webContents.executeJavaScript(`hookline.lastSite().then(() => 'accepted', (e) => e.message)`)
    })
    expect(stranger).toContain('Request refused')
    await app.close()
  })
})

const blockMap = (app: ElectronApplication, blocked: boolean) =>
  app.evaluate(({ session }, blocked) => {
    session.defaultSession.webRequest.onBeforeRequest((d, done) => done({ cancel: blocked && d.url.includes('openfreemap') }))
  }, blocked)

test('radar works without the base map, which returns by itself', async () => {
  const { app, page } = await openFake(feed(), { waitFor: 'made-KTLX|REF|0' })
  await blockMap(app, true)
  await page.reload()
  await page.locator('body[data-drawn="made-KTLX|REF|0"]').waitFor()
  await expect(page.getByTestId('map-notice')).toContainText(/map is unavailable/i)
  expect(await countOf(app, page, HOT)).toBeGreaterThan(50_000)

  await blockMap(app, false)
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await expect(page.getByTestId('map-notice')).toBeHidden()
  await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('OpenStreetMap')
  await expect.poll(() => countOf(app, page, HOT)).toBeGreaterThan(50_000)
  await app.close()
})

test('a failed station list is asked for again', async () => {
  const { app, page } = await openFake({ sites: [], last: null, scans: {} })
  await app.evaluate((_electron, site) => Object.assign((globalThis as any).feed, { sites: [site], last: 'KTLX', scans: { KTLX: { code: 210 } }, sitesFail: 1 }), KTLX)
  await page.reload()
  await expect(page.getByTestId('notice')).toContainText(/list of radars/i)
  await expect(page.getByTestId('message-0')).toBeHidden() // No circles yet, so nothing to click.
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await page.locator('body[data-drawn="made-KTLX|REF|0"]').waitFor()
  await expect(page.getByTestId('notice')).toHaveText('')
  await app.close()
})

test('the page comes back after a crash', async () => {
  const { app } = await openFake(feed(), { waitFor: 'made-KTLX|REF|0' })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.forcefullyCrashRenderer())
  const drawn = () => app.evaluate(({ BrowserWindow }) => {
    const { webContents } = BrowserWindow.getAllWindows()[0]!
    return webContents.isCrashed() || webContents.isLoading() ? 'not yet' : webContents.executeJavaScript('document.body?.dataset.drawn').catch(() => 'not yet')
  })
  await expect.poll(drawn, { timeout: 15_000 }).toBe('made-KTLX|REF|0')
  await app.close()
})

test('a second copy hands over to the first and closes', async () => {
  const profile = await freshProfile()
  const { app } = await launch(profile)
  const copy = spawn(electronPath as unknown as string, ['.'], { env: { ...process.env, HOOKLINE_USER_DATA: profile }, stdio: 'ignore' })
  const closed = await Promise.race([
    new Promise((done) => copy.once('exit', () => done('closed'))),
    new Promise((done) => setTimeout(() => done('still open'), 8000)),
  ])
  if (closed !== 'closed') copy.kill()
  expect(closed).toBe('closed')
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
  await app.close()
})

test('the About panel says not to rely on the app alone, and keys do nothing behind it', async () => {
  const { app, page, errors } = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 210 } } }, { waitFor: 'made-KTLX|REF|0' })
  await page.getByTestId('about-open').click()
  const about = page.getByRole('dialog', { name: 'Hookline' })
  await expect(about).toContainText('Do not rely on Hookline alone for warnings')
  await expect(about.getByRole('heading', { name: 'Hookline' })).toBeInViewport()
  await page.keyboard.press('2')
  await page.waitForTimeout(400)
  await expect(page.getByTestId('product-REF')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
  await expect(about).toBeHidden()
  await page.keyboard.press('2')
  await expect(page.getByTestId('product-CLEAN')).toHaveAttribute('aria-pressed', 'true')
  expect(errors).toEqual([])
  await app.close()
})
