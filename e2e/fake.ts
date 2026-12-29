import { expect, type ElectronApplication, type Page } from '@playwright/test'
import type { Alert } from '../src/core/alerts'
import type { Buoy } from '../src/core/buoys'
import type { SatelliteImage } from '../src/core/satellite'
import type { Motion } from '../src/core/products/motion'
import type { TropicalStorm } from '../src/core/tropical'
import type { Grid, Moment, Product } from '../src/core/types'
import type { BuoyStatus, RadarStatus, Site, StormStatus, TiltInfo, TropicalStatus, ViewSettings } from '../src/shared/api'
import { freshProfile, launch } from './launch'

export const KTLX: Site = { id: 'KTLX', name: 'Norman', lat: 35.33305, lon: -97.27775, elevM: 369.72 }
export const KVNX: Site = { id: 'KVNX', name: 'Vance', lat: 36.74083, lon: -98.12749, elevM: 368.81 }
export const PAEC: Site = { id: 'PAEC', name: 'Nome', lat: 64.51139, lon: -165.295, elevM: 16.46 }

export interface FakeScan {
  elevationDeg?: number
  rows?: number
  gates?: number
  /** Gates that hold `code`. Everything else holds 0. All of them when left out. */
  lit?: { rows: number[]; gates: number[] }
  code: number
  scale?: number
  offset?: number
  /** Whether choosing the site reports this scan at once. */
  silent?: boolean
  /** The main process no longer holds the scan. */
  gone?: boolean
  delayMs?: number
  minutesOld?: number
  antennaM?: number
  /** Two tilts with these moments when left out. */
  tilts?: TiltInfo[]
  /** The radar is still making it. */
  live?: true
}
/** What the main process says about one product. Anything left out is as for the scan. */
export interface FakeAnswer extends Pick<FakeScan, 'rows' | 'gates' | 'lit' | 'scale' | 'offset' | 'delayMs' | 'minutesOld'> {
  code?: number
  atLeastBit?: number
  none?: string
  /** Asking fails, as when the feed cannot be reached. */
  fails?: boolean
  /** A grid instead of a sweep. `cells` are the ones that hold `code`, all of them when left out. */
  grid?: Pick<Grid, 'west' | 'north' | 'stepDeg' | 'cols' | 'rows'> & { cells?: number[] }
}
export interface FakeFeed {
  sites: Site[]
  last: string | null
  scans: Record<string, FakeScan>
  /** Past scans, oldest first. The last one is the newest scan. Each code fills the whole circle. `early`: a better picture can still come. */
  past?: { minutesOld: number; code: number; broken?: boolean; delayMs?: number; early?: boolean }[]
  /** The storms' average movement at past scans, by their id. Null when left out. */
  motions?: Record<string, Motion | 'fails'>
  motionDelayMs?: number
  alerts?: Alert[]
  /** Active hurricanes and tropical storms. None when left out. */
  tropical?: TropicalStorm[]
  /** The readings of buoys. None when left out. */
  buoys?: Buoy[]
  /** Asking for the past scans fails. */
  listFails?: boolean
  /** How many times the station list fails before it works. */
  sitesFail?: number
  /** Differs from the scan for these products, also in the loop. */
  answers?: Partial<Record<Product, FakeAnswer>>
  /** What the satellites see. Nothing when left out. The newest lightning file has just come, unless `newestMinutesOld` says otherwise. Null: there is no file. */
  sky?: { image?: Omit<SatelliteImage, 'raw' | 'startMs'> & { code: number; minutesOld?: number }; none?: string; fails?: boolean; flashes?: { lat: number; lon: number; minutesOld: number }[] | null; newestMinutesOld?: number | null }
  /** What was saved. The full view with one map when left out, and null on a first start. */
  view?: Partial<ViewSettings> | null | 'refused'
}

/**
 * Opens the app on made-up data. It first starts with no site chosen, so the live
 * feed never runs, then swaps the feed and reloads the page.
 */
export async function openFake(feed: FakeFeed, options: { waitFor?: string; profile?: string } = {}) {
  const opened = await launch(options.profile ?? await freshProfile())
  await opened.app.evaluate(({ ipcMain, BrowserWindow }, feed) => {
    const g = globalThis as unknown as { feed: typeof feed; asked: string[]; watched: boolean[]; saved: unknown[]; chosen: string | null; sendAlerts(status: object): void; sendTropical(status: object): void; sendBuoys(status: object): void }
    // The real feeds of warnings, hurricanes and buoys are already running. Keep what they send away from the page.
    const contents = BrowserWindow.getAllWindows()[0]!.webContents
    const send = contents.send.bind(contents)
    contents.send = (channel: string, ...args: unknown[]) => { if (channel !== 'alerts:status' && channel !== 'tropical:status' && channel !== 'buoys:status') send(channel, ...args) }
    g.sendAlerts = (status) => send('alerts:status', status)
    g.sendTropical = (status) => send('tropical:status', { storms: [], unread: 0, agoMs: 0, failed: false, nowMs: Date.now(), ...status })
    g.sendBuoys = (status) => send('buoys:status', { buoys: [], agoMs: 0, failed: false, nowMs: Date.now(), ...status })
    g.feed = feed
    g.asked = []
    g.watched = []
    g.saved = []
    g.chosen = null
    const statusOf = (site: string) => {
      const s = g.feed.scans[site]
      const moments = ['REF', 'VEL', 'SW', 'ZDR', 'RHO', 'PHI']
      const low = s?.elevationDeg ?? 0.5
      const scan = s && {
        site, id: `made-${site}`, startMs: Date.now() - (s.minutesOld ?? 0) * 60_000, ...(s.antennaM === undefined ? {} : { antennaM: s.antennaM }), ...(s.live ? { live: true } : {}),
        tilts: s.tilts ?? [{ elevationDeg: low, moments }, { elevationDeg: low + 1, moments }],
      }
      return { site, loading: false, problem: null, nowMs: Date.now(), scan: scan ?? null }
    }
    for (const c of ['sites:list', 'site:last', 'site:select', 'radar:sweep', 'radar:product', 'loop:list', 'loop:frame', 'loop:motion', 'alerts:watch', 'tropical:watch', 'buoys:watch', 'view:load', 'view:save', 'sky:image', 'sky:flashes']) ipcMain.removeHandler(c)
    ipcMain.handle('view:load', () => {
      const { view } = g.feed
      if (view === 'refused') throw new Error('Request refused')
      return view === null ? null : { simple: false, panes: 1, products: ['REF'], ...view }
    })
    ipcMain.handle('view:save', (_e, view: unknown) => { g.saved.push(view) })
    // Like the real one, which only knows the site that was chosen last.
    const mustBeChosen = (site: string) => { if (site !== g.chosen) throw new Error('Not the chosen site') }
    ipcMain.handle('sky:image', (_e, site: string, band: string, atMs: number | null) => {
      g.asked.push(`sky ${band} ${atMs}`)
      mustBeChosen(site)
      const { image, none, fails } = g.feed.sky ?? {}
      if (fails) throw new Error('offline')
      if (!image) return { none: none ?? 'No picture.' }
      const { code, minutesOld = 2, ...rest } = image
      return { image: { ...rest, band, startMs: (atMs ?? Date.now()) - minutesOld * 60_000, raw: new Uint16Array(rest.cols * rest.rows).fill(code) } }
    })
    ipcMain.handle('sky:flashes', (_e, site: string, atMs: number | null) => {
      g.asked.push(`flashes ${atMs}`)
      mustBeChosen(site)
      const { flashes, newestMinutesOld = 0 } = g.feed.sky ?? {}
      if (flashes === null) return null
      const before = (minutes: number) => (atMs ?? Date.now()) - minutes * 60_000
      return { flashes: (flashes ?? []).map(({ minutesOld, ...f }) => ({ ...f, timeMs: before(minutesOld) })), newestMs: newestMinutesOld === null ? null : before(newestMinutesOld) }
    })
    /** A sweep or a grid, or the reason that there is none. */
    const answer = async (product: string, site: string, elevationDeg: number, scan: FakeScan) => {
      const s = { ...scan, ...g.feed.answers?.[product as Product] }
      if (s.delayMs) await new Promise((done) => setTimeout(done, s.delayMs))
      if (s.fails) throw new Error('offline')
      if (s.none !== undefined) return { none: s.none }
      // A little more, because the page's clock can be some milliseconds behind.
      const timeMs = Date.now() - ((s.minutesOld ?? 1) + 0.05) * 60_000
      const coding = { scale: s.scale ?? 2, offset: s.offset ?? 66 }
      if (s.grid || ['MESH', 'MESHMAX', 'ROTATION'].includes(product)) {
        const at = g.feed.sites.find((x) => x.id === site)!
        const { cells, ...box } = s.grid ?? { west: at.lon - 2, north: at.lat + 2, stepDeg: 0.01, cols: 400, rows: 400, cells: undefined }
        const raw = new Uint16Array(box.cols * box.rows)
        if (cells) for (const i of cells) raw[i] = s.code
        else raw.fill(s.code)
        return { picture: { grid: { product, timeMs, ...box, ...coding, raw } } }
      }
      const { rows = 360, gates = 1000 } = s
      const raw = new Uint16Array(rows * gates)
      if (s.lit) for (const r of s.lit.rows) for (const gate of s.lit.gates) raw[r * gates + gate] = s.code
      else raw.fill(s.code)
      const sweep = {
        moment: product, elevationDeg, startMs: timeMs, azWidthDeg: rows ? 360 / rows : 1,
        azimuthsDeg: Float32Array.from({ length: rows }, (_, i) => ((i + 0.5) * 360) / rows),
        gateCount: gates, firstGateKm: 2.125, gateKm: 0.25, ...coding, raw, ...(s.atLeastBit ? { atLeastBit: s.atLeastBit } : {}),
      }
      return { picture: { sweep, ...(s.antennaM === undefined ? {} : { antennaM: s.antennaM }) } }
    }
    ipcMain.handle('sites:list', () => {
      if (g.feed.sitesFail) { g.feed.sitesFail--; throw new Error('HTTP 503') }
      return g.feed.sites
    })
    ipcMain.handle('site:last', () => g.feed.last)
    ipcMain.handle('site:select', (e, id: string) => {
      g.chosen = id
      if (g.feed.scans[id] && !g.feed.scans[id].silent) e.sender.send('radar:status', statusOf(id))
    })
    ipcMain.handle('tropical:watch', (_e, on: boolean) => {
      g.watched.push(on)
      if (on) g.sendTropical({ storms: g.feed.tropical ?? [] })
    })
    ipcMain.handle('buoys:watch', (_e, on: boolean) => { if (on) g.sendBuoys({ buoys: g.feed.buoys ?? [] }) })
    ipcMain.handle('alerts:watch', () => {
      g.sendAlerts({ alerts: g.feed.alerts ?? [], agoMs: 0, nowMs: Date.now(), atLeastMs: Date.now() })
    })
    const openedMs = Date.now() // A past scan keeps its time, also when the minute changes during a test.
    const pastId = (i: number) => (i === g.feed.past!.length - 1 ? `made-${g.feed.last}` : `past-${g.feed.past![i]!.minutesOld}`)
    ipcMain.handle('loop:list', (_e, count: number) => {
      if (g.feed.listFails) throw new Error('offline')
      return (g.feed.past ?? []).map((p, i) => ({ id: pastId(i), startMs: openedMs - p.minutesOld * 60_000 })).slice(-count)
    })
    ipcMain.handle('loop:frame', async (_e, id: string, product: string, elevationDeg: number, far: boolean) => {
      const p = g.feed.past!.find((_p, i) => pastId(i) === id)!
      g.asked.push(`${id} ${product} ${elevationDeg}${far ? ' far' : ''}`)
      if (p.delayMs) await new Promise((done) => setTimeout(done, p.delayMs))
      const final = !p.early
      if (p.broken) return { picture: null, final }
      const a = await answer(product, g.feed.last!, elevationDeg, { code: p.code, minutesOld: p.minutesOld })
      return { picture: 'picture' in a ? a.picture : null, final }
    })
    ipcMain.handle('loop:motion', async (_e, id: string) => {
      g.asked.push(`motion ${id}`)
      if (g.feed.motionDelayMs) await new Promise((done) => setTimeout(done, g.feed.motionDelayMs))
      const motion = g.feed.motions?.[id] ?? null
      if (motion === 'fails') throw new Error('offline')
      return motion
    })
    ipcMain.handle('radar:product', async (_e, scanId: string, tilt: number, product: string) => {
      g.asked.push(`${scanId} ${product} tilt ${tilt}`)
      const site = scanId.replace('made-', '')
      const s = g.feed.scans[site]
      if (!s || s.gone) return null
      return answer(product, site.slice(0, 4), s.elevationDeg ?? 0.5, { ...s })
    })
  }, feed)
  opened.errors.length = 0
  await opened.page.reload()
  await opened.page.locator('body[data-ready="true"]').waitFor()
  await opened.page.locator('body[data-map="ready"]').waitFor() // So that it does not arrive in the middle of a check.
  if (options.waitFor) await opened.page.locator(`body[data-drawn="${options.waitFor}"]`).waitFor()
  return opened
}

export const changeFeed = (app: ElectronApplication, site: string, change: Partial<FakeScan>) =>
  app.evaluate((_electron, { site, change }) => {
    const { feed } = globalThis as unknown as { feed: FakeFeed }
    Object.assign(feed.scans[site]!, change)
  }, { site, change })

export const sendStatus = (app: ElectronApplication, status: Partial<RadarStatus> & { site: string }) =>
  app.evaluate(({ BrowserWindow }, status) => {
    BrowserWindow.getAllWindows()[0]!.webContents.send('radar:status', { loading: false, problem: null, nowMs: Date.now(), scan: null, ...status })
  }, status)

export const scanInfo = (site: string) => ({
  site, id: `made-${site}`, startMs: 0, tilts: [{ elevationDeg: 0.5, moments: ['REF', 'VEL', 'SW', 'ZDR', 'RHO', 'PHI'] as Moment[] }],
})

/** Everything the page asked the feed for, and every view it saved. */
export const asked = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked)
/** Each time the page switched the hurricanes on or off. */
export const watched = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as { watched: boolean[] }).watched)
export const saved = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as { saved: ViewSettings[] }).saved)
export const changeAnswer = (app: ElectronApplication, product: Product, answer: FakeAnswer) =>
  app.evaluate((_electron, { product, answer }) => {
    const { feed } = globalThis as unknown as { feed: FakeFeed }
    feed.answers = { ...feed.answers, [product]: answer }
  }, { product, answer })

/** Changes anything else about the feed. */
export const setFeed = (app: ElectronApplication, change: Partial<FakeFeed>) =>
  app.evaluate((_electron, change) => void Object.assign((globalThis as unknown as { feed: FakeFeed }).feed, change), change)

/** Chooses a product, from the menu if need be. */
export async function pick(page: Page, product: Product): Promise<void> {
  const button = page.getByTestId(`product-${product}`)
  if (!(await button.isVisible())) await page.getByTestId('product-open').click()
  await button.click()
}
export async function tiltTo(page: Page, tilt: number): Promise<void> {
  await page.getByTestId('tilt-open').click()
  await page.getByTestId(`tilt-${tilt}`).click()
}
export async function setPanes(page: Page, count: number): Promise<void> {
  await page.getByTestId('panes-open').click()
  await page.getByTestId(`panes-${count}`).click()
}
export async function setSimple(page: Page, simple: boolean): Promise<void> {
  await page.getByTestId('product-open').click()
  await page.getByTestId(simple ? 'mode-simple' : 'mode-full').click()
  await page.keyboard.press('Escape')
}
/** Chooses a unit of speeds or of distances for the full view, by the test id of its button: 'speed-kt', 'distance-km'. */
export async function setUnit(page: Page, button: string): Promise<void> {
  await page.getByTestId('product-open').click()
  await page.getByTestId(button).click()
  await expect(page.getByTestId(button)).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')
}
export const drawn = (page: Page, pane: number, what: string) => page.locator(`[data-testid="pane-${pane}"][data-drawn="${what}"]`).waitFor()
export const setSize = (app: ElectronApplication, width: number, height: number) =>
  app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setSize(...size), [width, height] as [number, number])

/** Looks for one color on the map. Sending back every place is slow, so large areas are only counted. */
async function scanMap(app: ElectronApplication, page: Page, color: readonly number[], places: boolean, area = '#map') {
  const box = (await page.locator(area).boundingBox())!
  // The whole window, cut afterwards: in a hidden window a picture with `clip` empties every canvas until it is drawn again.
  const png = (await page.screenshot({ scale: 'css' })).toString('base64')
  const [left, top] = [Math.round(box.x), Math.round(box.y)]
  const cut = { x: left, y: top, width: Math.round(box.x + box.width) - left, height: Math.round(box.y + box.height) - top }
  // The legend shows the same colors, some text has colors of its own, and the Colors panel shows every palette.
  const over = (await Promise.all((await page.locator('.legend, .heading, #colors').all()).map((e) => e.boundingBox()))).filter((b) => b !== null)
  const skip = over.map((b) => ({ left: b.x - box.x, top: b.y - box.y, right: b.x - box.x + b.width, bottom: b.y - box.y + b.height }))
  const found = await app.evaluate(({ nativeImage }, { png, color, places, skip, cut, shift }) => {
    const image = nativeImage.createFromBuffer(Buffer.from(png, 'base64')).crop(cut)
    const { width } = image.getSize()
    const b = image.toBitmap()
    const [red, green, blue] = color as [number, number, number]
    const pixels: [number, number][] = []
    let count = 0
    for (let i = 0; i < b.length / 4; i++) {
      if (Math.abs(b[i * 4 + 2]! - red) > 6 || Math.abs(b[i * 4 + 1]! - green) > 6 || Math.abs(b[i * 4]! - blue) > 6) continue
      const [x, y] = [(i % width) + 0.5 + shift.x, Math.floor(i / width) + 0.5 + shift.y]
      if (skip.some((s) => x > s.left && x < s.right && y > s.top && y < s.bottom)) continue
      count++
      if (places) pixels.push([x, y])
    }
    return { count, pixels }
  }, { png, color: [...color], places, skip, cut, shift: { x: left - box.x, y: top - box.y } })
  return { ...found, box }
}

/** Centers of all map pixels of one color, relative to the map. For small shapes. */
export const pixelsOf = (app: ElectronApplication, page: Page, color: readonly number[]) => scanMap(app, page, color, true)
export const countOf = async (app: ElectronApplication, page: Page, color: readonly number[], pane?: number) =>
  (await scanMap(app, page, color, false, pane === undefined ? '#map' : `[data-testid="pane-${pane}"]`)).count

export const sendAlerts = (app: ElectronApplication, alerts: Alert[], checkedAgoMs: number | null = 0) =>
  app.evaluate((_electron, { alerts, checkedAgoMs }) => {
    ;(globalThis as unknown as { sendAlerts(status: object): void }).sendAlerts({ alerts, agoMs: checkedAgoMs, nowMs: Date.now(), atLeastMs: Date.now() })
  }, { alerts, checkedAgoMs })

export const sendTropical = (app: ElectronApplication, status: Partial<TropicalStatus>) =>
  app.evaluate((_electron, status) => (globalThis as unknown as { sendTropical(status: object): void }).sendTropical(status), status)

export const sendBuoys = (app: ElectronApplication, status: Partial<BuoyStatus>) =>
  app.evaluate((_electron, status) => (globalThis as unknown as { sendBuoys(status: object): void }).sendBuoys(status), status)

export const sendStorms = (app: ElectronApplication, status: Partial<StormStatus> & { site: string }) =>
  app.evaluate(({ BrowserWindow }, status) => {
    BrowserWindow.getAllWindows()[0]!.webContents.send('storms:status', { timeMs: Date.now() - 300_000, nowMs: Date.now(), loading: false, detailed: true, rotationLoaded: true, storms: [], rotations: [], problem: null, ...status })
  }, status)
