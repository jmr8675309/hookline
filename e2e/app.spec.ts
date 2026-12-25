import { expect, test, type ElectronApplication } from '@playwright/test'
import electronPath from 'electron'
import { spawn } from 'node:child_process'
import type { Product } from '../src/core/types'
import { HOME_VIEW } from '../src/shared/view'
import { colorAt, PALETTES } from '../src/core/colors'
import { countOf, KTLX, KVNX, openFake, PAEC, saved, setPanes, setSimple, setSize } from './fake'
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

test('a radar is chosen by typing its ID or a part of its name, with the keyboard alone, in both views', async () => {
  const scans = { KTLX: { code: 210 }, KVNX: { code: 130 }, PAEC: { code: 210 } }
  const { app, page, errors } = await openFake({ sites: [KTLX, KVNX, PAEC], last: 'KTLX', scans }, { waitFor: 'made-KTLX|REF|0' })
  const [pop, box, options, id] = [page.locator('#site-pop'), page.getByTestId('site-search'), page.getByTestId('site-option'), page.getByTestId('site-id')]
  const chosen = (n: number) => options.nth(n)

  // The key opens the box, and the slash is not typed into it. With nothing typed, the nearest radars come first.
  await page.keyboard.press('/')
  await expect(pop).toBeVisible()
  await expect(box).toBeFocused()
  await expect(box).toHaveValue('')
  await expect(options).toHaveText(['KTLX Norman', 'KVNX Vance', 'PAEC Nome'])
  await expect(chosen(0)).toHaveAttribute('aria-selected', 'true')
  // A part of a name, in small letters. Enter takes the first.
  await page.keyboard.type('van')
  await expect(options).toHaveText(['KVNX Vance'])
  await page.keyboard.press('Enter')
  await expect(pop).toBeHidden()
  await expect(id).toHaveText('KVNX')
  await expect(page.getByTestId('site-name')).toHaveText('Vance')
  await page.locator('body[data-drawn="made-KVNX|REF|0"]').waitFor()

  // A radar far away: the map goes there, and its picture is on screen.
  await page.keyboard.press('/')
  await page.keyboard.type('PAEC')
  await expect(options).toHaveText(['PAEC Nome'])
  await page.keyboard.press('Enter')
  await expect(id).toHaveText('PAEC')
  await page.locator('body[data-drawn="made-PAEC|REF|0"]').waitFor()
  await expect.poll(() => countOf(app, page, HOT)).toBeGreaterThan(50_000)

  // What is typed is text: a digit chooses no product, and a comma does not step the loop.
  await page.getByTestId('site-open').click()
  await expect(box).toBeFocused()
  await page.keyboard.type('2,')
  await expect(options).toHaveCount(0)
  await expect(page.getByTestId('site-none')).toHaveText('No radar has that ID or name.')
  await page.keyboard.press('Enter') // Nothing to choose.
  await expect(pop).toBeVisible()
  await expect(page.getByTestId('product-REF')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('scan-age')).not.toContainText('PAST')
  // The arrow keys go down and up the list, and around its ends.
  await box.fill('k')
  await expect(options).toHaveText(['KVNX Vance', 'KTLX Norman']) // Vance is nearer to Nome.
  await page.keyboard.press('ArrowDown')
  await expect(chosen(1)).toHaveAttribute('aria-selected', 'true')
  await expect(box).toHaveAttribute('aria-activedescendant', await chosen(1).getAttribute('id') as string)
  await page.keyboard.press('ArrowDown')
  await expect(chosen(0)).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowUp')
  await expect(chosen(1)).toHaveAttribute('aria-selected', 'true')
  // Escape closes it and chooses nothing. The keys then do their usual work again.
  await page.keyboard.press('Escape')
  await expect(pop).toBeHidden()
  await expect(id).toHaveText('PAEC')
  await page.keyboard.press('2')
  await expect(page.getByTestId('product-CLEAN')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('1')

  // A click chooses too. In the simple view, and in the narrowest window, it all works the same.
  await setSimple(page, true)
  await setSize(app, 900, 600)
  await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThan(910)
  await expect(page.getByTestId('site-open')).toHaveText('Radar: PAEC Nome')
  // The menu stands by its button from the moment it shows, before the page has heard that it opened: not where the
  // button was in the wider window.
  const atOnce = await page.evaluate(() => {
    const menu = document.querySelector<HTMLElement>('#site-pop')!
    menu.showPopover()
    const { left, right } = menu.getBoundingClientRect()
    menu.hidePopover()
    return { left, right }
  })
  expect(atOnce.left).toBeGreaterThanOrEqual(0)
  expect(atOnce.right).toBeLessThanOrEqual(900)
  await page.getByTestId('site-open').click()
  await page.keyboard.type('tlx')
  await expect(options).toHaveText(['KTLX Norman'])
  const [menu, bar] = [(await pop.boundingBox())!, (await page.locator('#bar').boundingBox())!]
  expect(menu.x).toBeGreaterThanOrEqual(0)
  expect(menu.y).toBeGreaterThanOrEqual(0)
  expect(menu.x + menu.width).toBeLessThanOrEqual(900)
  expect(menu.y + menu.height).toBeLessThanOrEqual(bar.y) // Above the bar, like every other menu.
  // Its button is whole, and the strip it stands in still has its two rows.
  const strip = await page.evaluate(() => {
    const [button, status] = [document.querySelector<HTMLElement>('#site-open')!, document.querySelector<HTMLElement>('#status')!]
    const r = button.getBoundingClientRect()
    return { whole: r.left >= 0 && r.right <= innerWidth && button.scrollWidth <= button.clientWidth + 1, rows: Math.round(status.clientHeight / parseFloat(getComputedStyle(status).lineHeight)), wide: status.scrollWidth - status.clientWidth }
  })
  expect(strip).toEqual({ whole: true, rows: 2, wide: 0 })
  await chosen(0).click()
  await expect(pop).toBeHidden()
  await expect(id).toHaveText('KTLX')
  await page.locator('body[data-drawn="made-KTLX|REF|0"]').waitFor()
  await page.keyboard.press('/')
  await page.keyboard.type('nome')
  await page.keyboard.press('Enter')
  await expect(id).toHaveText('PAEC')

  // About lists the key.
  await page.getByTestId('about-open').click()
  await expect(page.getByRole('dialog', { name: 'Hookline' }).locator('dl')).toContainText('/Choose a radar by typing its ID or name')
  await page.keyboard.press('/') // Nothing opens behind it.
  await page.waitForTimeout(200)
  await expect(pop).toBeHidden()
  expect(errors).toEqual([])
  await app.close()
})

test('keys go to the next map and the newest scan, open and close the three panels, and switch lightning', async () => {
  const past = [{ minutesOld: 20, code: 130 }, { minutesOld: 10, code: 130 }, { minutesOld: 1, code: 210 }]
  const view = { panes: 4 as const, products: ['REF', 'CLEAN', 'ZDR', 'RHO'] as Product[] }
  const { app, page, errors } = await openFake({ sites: [KTLX], last: 'KTLX', scans: { KTLX: { code: 210 } }, past, view }, { waitFor: 'made-KTLX|REF|0' })
  const active = () => page.locator('.pane.active').getAttribute('data-testid')
  const panels = async () => (await Promise.all(['storms', 'alerts', 'colors'].map(async (id) => ((await page.getByTestId(id).isVisible()) ? id : '')))).filter(Boolean)
  const lightning = page.getByTestId('lightning')

  // M goes to the next map, Shift+M to the one before, and both go around at the ends.
  expect(await active()).toBe('pane-0')
  await page.keyboard.press('m')
  expect(await active()).toBe('pane-1')
  await expect(page.getByTestId('heading-1')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('m')
  await page.keyboard.press('m')
  expect(await active()).toBe('pane-3')
  await page.keyboard.press('m')
  expect(await active()).toBe('pane-0')
  await page.keyboard.press('Shift+M')
  expect(await active()).toBe('pane-3')
  await page.keyboard.press('Shift+M')
  expect(await active()).toBe('pane-2')
  // The product keys now change that map.
  await expect(page.getByTestId('heading-2').locator('b')).toHaveText('Differential reflectivity (ZDR)')
  await page.keyboard.press('1')
  await expect(page.getByTestId('heading-2').locator('b')).toHaveText('Reflectivity')
  await expect(page.getByTestId('heading-0').locator('b')).toHaveText('Reflectivity')
  await expect(page.getByTestId('heading-3').locator('b')).toHaveText('Correlation (CC)')

  // N goes back to the newest scan.
  await page.keyboard.press(',')
  await expect(page.getByTestId('scan-age')).toContainText('PAST')
  await page.keyboard.press('n')
  await expect(page.getByTestId('scan-age')).not.toContainText('PAST')
  await expect(page.getByTestId('loop-live')).toBeDisabled()
  await page.keyboard.press('n') // Already there: nothing happens.
  await expect(page.getByTestId('scan-age')).not.toContainText('PAST')

  // S, W and C open and close the three panels, as their buttons do. Only one is open.
  expect(await panels()).toEqual([])
  await page.keyboard.press('s')
  expect(await panels()).toEqual(['storms'])
  await expect(page.getByTestId('storms-open')).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('w')
  expect(await panels()).toEqual(['alerts'])
  await page.keyboard.press('c')
  expect(await panels()).toEqual(['colors'])
  await page.keyboard.press('c')
  expect(await panels()).toEqual([])
  await page.keyboard.press('w')
  await page.keyboard.press('w')
  expect(await panels()).toEqual([])
  // A capital letter does the same, as with Caps Lock on. A key that is held down acts once.
  await page.keyboard.press('S')
  expect(await panels()).toEqual(['storms'])
  await page.keyboard.down('s')
  expect(await panels()).toEqual([])
  await page.keyboard.down('s')
  await page.keyboard.down('s')
  await page.keyboard.up('s')
  expect(await panels()).toEqual([])

  // L switches lightning on and off, and the choice is saved like the button's.
  await expect(lightning).toHaveAttribute('aria-pressed', 'false')
  await page.keyboard.press('l')
  await expect(lightning).toHaveAttribute('aria-pressed', 'true')
  expect((await saved(app)).at(-1)!.lightning).toBe(true)
  await page.keyboard.press('l')
  await expect(lightning).toHaveAttribute('aria-pressed', 'false')
  expect((await saved(app)).at(-1)!.lightning).toBe(false)

  // None of them does anything with Ctrl held, in a box where they are text, or behind About.
  await page.keyboard.press('Control+s')
  await page.keyboard.press('Control+l')
  await page.keyboard.press('/')
  await page.keyboard.type('swclnm')
  await expect(page.getByTestId('site-search')).toHaveValue('swclnm')
  await page.keyboard.press('Escape')
  await page.getByTestId('about-open').click()
  const keys = page.getByRole('dialog', { name: 'Hookline' }).locator('dl')
  for (const key of ['s', 'w', 'c', 'l', 'm', 'n']) await page.keyboard.press(key)
  await page.waitForTimeout(300)
  expect(await panels()).toEqual([])
  await expect(lightning).toHaveAttribute('aria-pressed', 'false')
  expect(await active()).toBe('pane-2')
  // About lists every one of them.
  await expect(keys.locator('dt')).toHaveText(['1 to 6', '[ and ]', 'Space', ', and .', 'N', 'M and Shift+M', 'S, W and C', 'L', '/', 'Escape'])
  await expect(keys).toContainText('Back to the newest scan')
  await expect(keys).toContainText('Open or close Storms, Warnings and Colors')
  await expect(keys).toContainText('Lightning on or off')
  await page.keyboard.press('Escape')

  // With one map there is no other map to go to.
  await setPanes(page, 1)
  await page.keyboard.press('m')
  await page.keyboard.press('Shift+M')
  await expect(page.locator('.pane')).toHaveCount(1)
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
