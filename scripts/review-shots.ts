/**
 * Takes pictures of the real app on live data, for a review: every product in the full
 * view, the simple view, and 1, 2, 4 and 8 maps. Nothing is made up: a product that has
 * no picture right now is photographed with the sentence the app shows instead.
 *
 *   npm run build
 *   node scripts/review-shots.ts review-shots/before KBOX
 *
 * The window stays hidden. Writes JPEG files and a report.json with what each one shows
 * and how long the app took to draw it.
 */
import { _electron, type ElectronApplication, type Page } from '@playwright/test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { registerHooks } from 'node:module'
import type { Product } from '../src/core/types'

// Node needs the file ending that the app's own imports leave out.
registerHooks({
  resolve(specifier, context, next) {
    const ours = specifier.startsWith('.') && !context.parentURL?.includes('/node_modules/')
    return next(ours ? `${specifier}.ts` : specifier, context)
  },
})
const { CATALOG, SIMPLE } = await import('../src/core/products/catalog')

const [outArg, site = 'KBOX'] = process.argv.slice(2)
if (!outArg) throw new Error('Usage: node scripts/review-shots.ts <folder> [SITE]')
const out = resolve(outArg)
const WAIT_MS = 45_000

interface Shot { file: string; view: 'simple' | 'full'; what: string; drawn: string | null; heading: string; message: string; legend: string; age: string; readout: string; drawMs: string | null; note?: string }
const shots: Shot[] = []

async function save(app: ElectronApplication, page: Page, file: string): Promise<void> {
  // The whole window: in a hidden window a clipped picture empties every canvas.
  const png = (await page.screenshot({ scale: 'css' })).toString('base64')
  const jpeg = await app.evaluate(({ nativeImage }, png) => nativeImage.createFromBuffer(Buffer.from(png, 'base64')).toJPEG(86).toString('base64'), png)
  await writeFile(join(out, file), Buffer.from(jpeg, 'base64'))
}

/** Only what can be seen: a hidden part of the legend is not part of the picture. */
const text = async (page: Page, selector: string) => ((await page.locator(selector).first().innerText({ timeout: 2000 }).catch(() => '')) ?? '').replace(/\s+/g, ' ').trim()

async function describe(page: Page, pane = 0) {
  const root = `[data-testid="pane-${pane}"]`
  const hidden = await page.locator(`${root} [data-testid="message-${pane}"]`).isHidden()
  const legendShown = await page.locator(`${root} .legend`).isVisible()
  return {
    drawn: await page.locator(root).getAttribute('data-drawn'),
    heading: await text(page, `${root} .heading`),
    message: hidden ? '' : await text(page, `${root} [data-testid="message-${pane}"]`),
    legend: legendShown ? await text(page, `${root} .legend`) : '',
    age: `${await text(page, '[data-testid="scan-time"]')} ${await text(page, '[data-testid="scan-age"]')}`.trim(),
    readout: await text(page, '[data-testid="readout"]'),
    drawMs: await page.locator('body').getAttribute('data-draw-ms'),
  }
}

/** Until the map shows this product, or a sentence that is not "Loading". */
async function settle(page: Page, product: Product, pane = 0): Promise<string | undefined> {
  const root = `[data-testid="pane-${pane}"]`
  try {
    await page.waitForFunction(({ root, product, pane }) => {
      const drawn = document.querySelector<HTMLElement>(root)?.dataset['drawn'] ?? ''
      if (drawn.includes(`|${product}|`)) return true
      const message = document.querySelector<HTMLElement>(`${root} [data-testid="message-${pane}"]`)
      return drawn === 'none' && !!message && !message.hidden && message.textContent !== 'Loading'
    }, { root, product, pane }, { timeout: WAIT_MS })
  } catch {
    return `Nothing settled within ${WAIT_MS / 1000} s`
  }
  await page.waitForTimeout(1200) // Base map tiles and the first frame.
  return undefined
}

async function pick(page: Page, product: Product): Promise<string | null> {
  await page.getByTestId('product-open').click()
  const button = page.getByTestId(`product-${product}`)
  if ((await button.getAttribute('aria-disabled')) === 'true') {
    const why = await text(page, `[data-testid="product-${product}"] small`)
    await page.keyboard.press('Escape')
    return why || 'Not available'
  }
  await button.click()
  return null
}

async function setSimple(page: Page, simple: boolean): Promise<void> {
  await page.getByTestId('product-open').click()
  await page.getByTestId(simple ? 'mode-simple' : 'mode-full').click()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
}

async function setPanes(page: Page, count: number): Promise<void> {
  await page.getByTestId('panes-open').click()
  await page.getByTestId(`panes-${count}`).click()
}

async function products(app: ElectronApplication, page: Page, view: 'simple' | 'full', list: readonly Product[]): Promise<void> {
  const box = (await page.locator('#map').boundingBox())!
  for (const product of list) {
    const why = await pick(page, product)
    const name = CATALOG.find((p) => p.id === product)!.name
    const file = `${view}-${product}.jpg`
    let note = why ? `Cannot be chosen: ${why}` : await settle(page, product)
    // A place a little off the radar, so that the reading has something to say.
    await page.mouse.move(box.x + box.width * 0.56, box.y + box.height * 0.42)
    await page.waitForTimeout(250)
    await save(app, page, file)
    shots.push({ file, view, what: name, ...(await describe(page)), ...(note ? { note } : {}) })
    console.log(`${file}: ${shots.at(-1)!.drawn} ${shots.at(-1)!.message || shots.at(-1)!.legend} ${note ?? ''}`)
  }
}

async function panes(app: ElectronApplication, page: Page, view: 'simple' | 'full'): Promise<void> {
  for (const count of [1, 2, 4, 8]) {
    await setPanes(page, count)
    const notes: string[] = []
    for (let i = 0; i < count; i++) {
      const root = `[data-testid="pane-${i}"]`
      try {
        await page.waitForFunction(({ root, i }) => {
          const drawn = document.querySelector<HTMLElement>(root)?.dataset['drawn'] ?? ''
          const message = document.querySelector<HTMLElement>(`${root} [data-testid="message-${i}"]`)
          return (drawn !== '' && drawn !== 'none') || (drawn === 'none' && !!message && !message.hidden && message.textContent !== 'Loading')
        }, { root, i }, { timeout: WAIT_MS })
      } catch {
        notes.push(`map ${i + 1} did not settle`)
      }
    }
    await page.waitForTimeout(2500)
    const file = `${view}-maps-${count}.jpg`
    await save(app, page, file)
    const each = []
    for (let i = 0; i < count; i++) each.push(await describe(page, i))
    shots.push({ file, view, what: `${count} map${count > 1 ? 's' : ''}`, ...each[0]!, heading: each.map((e) => e.heading).join(' || '), message: each.map((e) => e.message).filter(Boolean).join(' || '), legend: each.map((e) => e.legend).join(' || '), ...(notes.length ? { note: notes.join(', ') } : {}) })
    console.log(`${file}: ${notes.join(', ') || 'all settled'}`)
  }
  await setPanes(page, 1)
}

async function extras(app: ElectronApplication, page: Page): Promise<void> {
  const snap = async (file: string, what: string) => {
    await page.waitForTimeout(700)
    await save(app, page, file)
    shots.push({ file, view: 'full', what, ...(await describe(page)) })
    console.log(file)
  }
  await pick(page, 'REF')
  await settle(page, 'REF')
  await page.getByTestId('product-open').click()
  await snap('menu-full.jpg', 'The product menu, full view')
  await page.keyboard.press('Escape')
  await page.getByTestId('alerts-open').click()
  await snap('warnings.jpg', 'The warnings list')
  await page.getByTestId('alerts-open').click()
  await page.getByTestId('storms-open').click()
  await snap('storms.jpg', 'The storms list')
  await page.getByTestId('storms-open').click()
  await page.getByTestId('layers-open').click()
  await page.getByTestId('satellite-IR').click()
  await page.getByTestId('lightning').click()
  await page.waitForTimeout(9000)
  await snap('layers-satellite.jpg', 'The layers menu with infrared satellite and lightning on')
  await page.getByTestId('satellite-OFF').click()
  await page.getByTestId('lightning').click()
  await page.keyboard.press('Escape')
  await page.getByTestId('about-open').click()
  await snap('about.jpg', 'The About window')
  await page.getByTestId('about-close').click()
}

/** The Colors panel at work on the same live data. Skipped for a version of the app that has none. */
async function colors(app: ElectronApplication, page: Page): Promise<void> {
  if ((await page.getByTestId('colors-open').count()) === 0) return
  const snap = async (file: string, what: string, view: 'simple' | 'full' = 'full') => {
    await page.waitForTimeout(900)
    await save(app, page, file)
    shots.push({ file, view, what, ...(await describe(page)) })
    console.log(file)
  }
  await pick(page, 'REF')
  await settle(page, 'REF')
  await page.getByTestId('colors-open').click()
  await snap('colors-full.jpg', 'The Colors panel in the full view: color points by exact value')
  for (const [id, name] of [['traditional', 'Traditional'], ['contrast', 'High contrast'], ['colorblind', 'Color-blind friendly']] as const) {
    await page.getByTestId(`palette-${id}`).click()
    await snap(`colors-reflectivity-${id}.jpg`, `Reflectivity in the built-in palette "${name}"`)
  }
  await page.getByTestId('palette-hookline').click()
  await page.getByTestId('colors-opacity').fill('50')
  await snap('colors-opacity.jpg', 'The radar picture half see-through')
  await page.getByTestId('colors-undo').click()
  await page.getByTestId('colors-tab-warnings').click()
  await snap('colors-warnings.jpg', 'Colors of the warning outlines, with a hint where one is hard to see')
  await page.getByTestId('colors-tab-radar').click()
  await pick(page, 'CLEAN')
  await settle(page, 'CLEAN')
  await page.getByTestId('palette-greenred').click()
  await snap('colors-velocity-greenred.jpg', 'Velocity in green and red')
  await page.getByTestId('palette-hookline').click()
  await pick(page, 'REF')
  await settle(page, 'REF')
  await setSimple(page, true)
  await snap('colors-simple.jpg', 'The Colors panel in the simple view: plain names', 'simple')
  await page.getByTestId('step-color-3').fill('#ff00ff')
  await snap('colors-simple-heavy.jpg', 'Heavy rain or snow made pink in the simple view', 'simple')
  await page.getByTestId('colors-reset-all').click()
  await page.getByTestId('colors-close').click()
  await setSimple(page, false)
}

/** What came after the first review: search, units, UTC, the storm table and a loop. Each is skipped by a version of the app that has none. */
async function newer(app: ElectronApplication, page: Page): Promise<void> {
  const snap = async (file: string, what: string) => {
    await page.waitForTimeout(900)
    await save(app, page, file)
    shots.push({ file, view: 'full', what, ...(await describe(page)) })
    console.log(file)
  }
  const has = async (id: string) => (await page.getByTestId(id).count()) > 0
  await pick(page, 'REF')
  await settle(page, 'REF')
  if (await has('site-search')) {
    await page.getByTestId('site-open').click()
    await page.keyboard.type('bos')
    await snap('search.jpg', 'Choosing a radar by typing a part of its name')
    await page.keyboard.press('Escape')
  }
  if (await has('speed-kt')) {
    await page.getByTestId('product-open').click()
    await page.getByTestId('speed-kt').click()
    await page.getByTestId('distance-nmi').click()
    if (await has('mode-utc')) await page.getByTestId('mode-utc').click()
    await snap('units-menu.jpg', 'The product menu with knots, nautical miles and UTC chosen')
    await page.keyboard.press('Escape')
    await page.mouse.move(520, 330)
    await snap('units-reading.jpg', 'The reading under the pointer and the times, in the chosen units and in UTC')
  }
  await page.getByTestId('storms-open').click()
  if (await has('storms-as-table')) {
    await page.getByTestId('storms-as-table').click()
    await snap('storms-table.jpg', 'The storms as a table, in the chosen units')
    await page.getByTestId('storms-as-list').click()
  }
  await page.getByTestId('storms-open').click()
  if (await has('loop-play')) {
    await page.getByTestId('loop-play').click()
    // The note says 'Loaded 3 of 10' while scans are still being read, and the loop's span once all are there.
    await page.waitForFunction(() => { const note = document.querySelector('[data-testid="loop-note"]')?.textContent ?? ''; return note !== '' && !/^Loaded|^Finding/.test(note) }, null, { timeout: 90_000 }).catch(() => {})
    await page.waitForTimeout(4000)
    await snap('loop.jpg', 'A loop of past scans playing, with its speed and length')
    await page.getByTestId('loop-play').click()
    if (await has('loop-live')) await page.getByTestId('loop-live').click().catch(() => {})
  }
  if (await has('speed-mph')) {
    await page.getByTestId('product-open').click()
    await page.getByTestId('speed-mph').click()
    await page.getByTestId('distance-mi').click()
    if ((await page.getByTestId('mode-utc').getAttribute('aria-pressed')) === 'true') await page.getByTestId('mode-utc').click()
    await page.keyboard.press('Escape')
  }
  await settle(page, 'REF')
}

await mkdir(out, { recursive: true })
const profile = await mkdtemp(join(tmpdir(), 'hookline-shots-'))
const all = CATALOG.map((p) => p.id)
await writeFile(join(profile, 'settings.json'), JSON.stringify({
  disclaimerAccepted: true, lastSite: site,
  view: { simple: false, panes: 1, products: ['REF', 'CLEAN', 'RHO', 'ZDR', 'SRV', 'ROTATION', 'MESHMAX', 'CLASS'], satellite: null, lightning: false },
}))
const app = await _electron.launch({ args: ['.'], env: { ...process.env, HOOKLINE_USER_DATA: profile, HOOKLINE_HIDDEN: '1' } as Record<string, string> })
const errors: string[] = []
try {
  const page = await app.firstWindow()
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  const started = Date.now()
  await page.locator('body[data-ready="true"]').waitFor()
  await page.locator('body[data-map="ready"]').waitFor({ timeout: 30_000 }).catch(() => console.log('The base map did not load'))
  const first = await settle(page, 'REF')
  const firstPictureMs = Date.now() - started
  console.log(`First picture after ${firstPictureMs} ms ${first ?? ''}`)
  await page.waitForTimeout(6000) // Storm reports and warnings arrive a little later.

  await products(app, page, 'full', all)
  await extras(app, page)
  await colors(app, page)
  await newer(app, page)
  await panes(app, page, 'full')
  await setSimple(page, true)
  await page.getByTestId('product-open').click()
  await page.waitForTimeout(400)
  await save(app, page, 'menu-simple.jpg')
  shots.push({ file: 'menu-simple.jpg', view: 'simple', what: 'The product menu, simple view', ...(await describe(page)) })
  await page.keyboard.press('Escape')
  await products(app, page, 'simple', SIMPLE)
  await panes(app, page, 'simple')
  await writeFile(join(out, 'report.json'), JSON.stringify({ site, takenAt: new Date().toISOString(), firstPictureMs, errors, shots }, null, 1))
  console.log(`${shots.length} pictures in ${out}. Page errors: ${errors.length}`)
} finally {
  await app.close().catch(() => {})
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {})
}
