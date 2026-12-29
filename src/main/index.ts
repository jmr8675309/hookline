import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, powerMonitor, protocol, screen, session, shell, type IpcMainInvokeEvent } from 'electron'
import { open, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import icon from '../../resources/icon.png?asset'
import { availableParallelism, cpus, uptime } from 'node:os'
import { MAX_COLOR_FILE_BYTES, colorFileName, decodeColorFile, withEnding } from '../core/color-file'
import { cleanColors } from '../core/color-settings'
import { MAX_PAL_BYTES } from '../core/pal-file'
import { isSiteId } from '../core/sites'
import { SleepClocks } from '../core/steady-time'
import { PRODUCTS } from '../core/products/catalog'
import { graphicsStatus, type SystemInfo } from '../core/system'
import type { Asked } from '../core/types'
import type { Site } from '../shared/api'
import { AlertService } from './alert-service'
import { FeedClock } from './clock'
import { firstWindowPlace, keptSettings, placeKeeper, SMALLEST_WINDOW, USUAL_WINDOW, windowPlace, type WindowPlace } from './kept-settings'
import { DecodePool } from './decode-pool'
import createDecodeWorker from './decode-worker?nodeWorker'
import { cacheUse, clearCache, fetchScan, keysUpTo, latestKey, trimCache, type LatestKeyOptions } from './feeds/level2'
import { fetchMovements, fetchProduct, latestProduct } from './feeds/level3'
import { LiveFeed, fetchPiece, listFolders, listPieces } from './feeds/live'
import { fetchGrid, inWorker } from './feeds/mrms'
import { fetchForecast, fetchStormList } from './feeds/nhc'
import { fetchOfficial } from './feeds/official'
import { loadSites } from './feeds/stations'
import createGridWorker from './grid-worker?nodeWorker'
import { LiveReader } from './live-reader'
import { LoopService } from './loop-service'
import { menuTemplate } from './menu'
import { MotionService } from './motion-service'
import { ProductService, isGrid } from './product-service'
import { quitAfterWrites } from './quit'
import createSatelliteWorker from './satellite-worker?nodeWorker'
import { SkyService } from './sky-service'
import { fetchFlashes, fetchSatellite } from './feeds/goes'
import { inWorkers } from './feeds/ranges'
import { RadarService } from './radar-service'
import { readJson, readJsonSurely, settled, updateJson, writeJson } from './store'
import { StormService } from './storm-service'
import { BuoyService } from './buoy-service'
import { fetchHour, fetchNewest, fetchStations } from './feeds/ndbc'
import { TropicalService } from './tropical-service'
import { isBand, parseView } from './view-settings'

const ORIGIN = 'app://hookline'
const DEV_URL = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']
const PAGE_ROOT = resolve(import.meta.dirname, '../renderer')
const TILE_HOST = 'tiles.openfreemap.org'
const LINK_HOSTS = ['openfreemap.org', 'openmaptiles.org', 'www.openmaptiles.org', 'www.openstreetmap.org', 'maplibre.org', 'creativecommons.org']
const CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "font-src 'self'",
  `img-src 'self' data: blob: https://${TILE_HOST}`, `connect-src 'self' https://${TILE_HOST}`,
  "worker-src 'self' blob:", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join('; ')
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json',
}

const MAX_FRAMES = 80
/** How far back to look for the last scan of a radar that is down. */
const LOOK_BACK_DAYS = 14
/** A page that crashes again sooner than this is not reloaded, so it cannot loop. */
const RELOAD_GAP_MS = 60_000
/** How long a closing window waits for its page to save what was changed a moment ago. */
const CLOSE_WAIT_MS = 1500
/** How long after the window was last moved or resized its place is saved. Both report many times a second. */
const PLACE_WAIT_MS = 500
/** How long quitting waits for settings that are still being written. A write takes milliseconds, unless the disk hangs. */
const QUIT_WAIT_MS = 3000

const profile = process.env['HOOKLINE_USER_DATA']
if (profile && !app.isPackaged) app.setPath('userData', profile)
// Two copies would fight over the same settings and saved scans. Must follow setPath.
const isOnlyCopy = app.requestSingleInstanceLock()
if (!isOnlyCopy) app.quit()

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
])

const dataFile = (name: string) => join(app.getPath('userData'), name)
/** Where downloaded scans are kept, so that a loop need not download them again. */
const scansFolder = () => dataFile('scans')

async function servePage(request: Request): Promise<Response> {
  const missing = new Response('Not found', { status: 404 })
  let path: string
  try {
    path = resolve(PAGE_ROOT, `.${decodeURIComponent(new URL(request.url).pathname)}`)
  } catch {
    return missing
  }
  if (!path.startsWith(PAGE_ROOT + sep)) return missing
  try {
    const type = MIME[extname(path)] ?? 'application/octet-stream'
    return new Response(await readFile(path), { headers: { 'content-type': type, 'content-security-policy': CSP } })
  } catch {
    return missing
  }
}

/** The page may load only its own files and the base map. */
function pageMayLoad(raw: string): boolean {
  const url = new URL(raw)
  if (['app:', 'blob:', 'data:', 'devtools:'].includes(url.protocol)) return true
  if (url.protocol === 'https:' && url.hostname === TILE_HOST) return true
  return DEV_URL !== undefined && url.host === new URL(DEV_URL).host
}

let sitesOnce: Promise<Site[]> | undefined
function listSites(): Promise<Site[]> {
  const file = dataFile('stations.json')
  sitesOnce ??= loadSites({ read: () => readJson(file), save: (json) => writeJson(file, json) }).catch((e) => {
    sitesOnce = undefined
    throw e
  })
  return sitesOnce
}
async function siteOf(id: string): Promise<Site> {
  const site = (await listSites()).find((s) => s.id === id)
  if (!site) throw new Error(`${id} is not in the list of radars`)
  return site
}

/** The page makes storm-relative velocity itself. */
const isAsked = (product: unknown): product is Asked => product !== 'SRV' && PRODUCTS.includes(product as Asked)

function handle<A extends unknown[], R>(channel: string, fn: (...args: A) => Promise<R>): void {
  ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    const from = event.senderFrame?.url ?? ''
    const trusted = from.startsWith(`${ORIGIN}/`) || (DEV_URL !== undefined && from.startsWith(DEV_URL))
    if (!trusted) throw new Error('Request refused')
    return fn(...(args as A))
  })
}

let page: BrowserWindow | null = null
const clock = new FeedClock()
const findKey = (site: string, options: LatestKeyOptions) =>
  clock.steady((now) => latestKey(site, now, { ...options, onReplyDate: (date) => clock.learn(date) }))
/** Sends to the page, unless it is closed or has crashed. */
const tell = (channel: string, message: unknown) => {
  if (page && !page.webContents.isCrashed()) page.webContents.send(channel, message)
}
const after = (ms: number, run: () => void) => {
  const timer = setTimeout(run, ms)
  return () => clearTimeout(timer)
}
const learn = (date: string | null) => clock.learn(date)
const pool = new DecodePool(() => createDecodeWorker({}), 4)
const radar = new RadarService({
  latestKey: (site, signal, before) => findKey(site, { signal, ...(before === undefined ? {} : { before }) }),
  olderKey: (site, signal, before) => findKey(site, { signal, days: LOOK_BACK_DAYS, ...(before === undefined ? {} : { before }) }),
  fetchScan: (key, signal) => fetchScan(key, { signal, cacheDir: scansFolder() }),
  decode: (file, signal) => pool.decode(file, signal),
  nowMs: () => clock.now(),
  emit: (status) => tell('radar:status', status),
  after,
})
/** One thread of its own, because it remembers the pieces it has read. Pieces come up to 20 seconds apart. */
const livePool = new DecodePool(() => createDecodeWorker({}), 1, undefined, undefined, 60_000)
const liveReader = new LiveReader({
  read: (pieces, known, signal) => livePool.work<'live'>({ kind: 'live', pieces, known }, signal),
  report: (site, scan) => radar.receive(site, scan),
})
const live = new LiveFeed({
  folders: (site, signal) => listFolders(site, { signal, onReplyDate: learn }),
  pieces: (site, folder, after, signal) => listPieces(site, folder, after, { signal, onReplyDate: learn }),
  fetchPiece: (piece, signal) => fetchPiece(piece, { signal }),
  nowMs: () => clock.now(),
  emit: (scan) => liveReader.receive(scan),
  after,
})
const unpack = inWorker(() => createGridWorker({}))
const products = new ProductService({
  make: (recipe, signal) => pool.work<'make'>({ kind: 'make', recipe }, signal),
  official: (request, held, signal) => fetchOfficial(request, { held, signal, decode: (file) => pool.work<'digital'>({ kind: 'digital', file }, signal) }),
  grid: (request, held, signal) => fetchGrid({ ...request, nowMs: clock.now() }, { held, signal, unpack }),
  siteOf,
  nowMs: () => clock.now(),
})
/** For the warnings: which of them are over must not wait while the PC sleeps. */
const awake = new SleepClocks(() => uptime() * 1000)
const alerts = new AlertService({
  fetch: (url, init) => fetch(url, init),
  clocks: awake,
  emit: (status) => tell('alerts:status', status),
  after,
})
const tropical = new TropicalService({
  list: (signal) => fetchStormList({ signal }),
  forecast: (file, signal) => fetchForecast(file, { signal }),
  nowMs: () => clock.now(),
  clocks: awake,
  emit: (status) => tell('tropical:status', status),
  after,
})
const buoys = new BuoyService({
  newest: (signal) => fetchNewest({ signal }),
  hour: (hour, signal) => fetchHour(hour, { signal }),
  stations: (signal) => fetchStations({ signal }),
  nowMs: () => clock.now(),
  clocks: awake,
  emit: (status) => tell('buoys:status', status),
  after,
})
const storms = new StormService({
  latest: (site, code, signal) => clock.steady((now) => latestProduct(site, code, now, { signal, onReplyDate: (date) => clock.learn(date) })),
  fetchFile: (key, signal) => fetchProduct(key, { signal }),
  nowMs: () => clock.now(),
  emit: (status) => tell('storms:status', status),
  after,
})
/** Apart from the live scan's decoder, so that a loop never delays it. */
const loopPool = new DecodePool(() => createDecodeWorker({}), Math.min(8, Math.max(2, availableParallelism() >> 1)), undefined, undefined, 15_000)
const loop = new LoopService({
  newestKey: () => radar.newestKey(),
  onScreen: () => radar.onScreen(),
  fromScreen: async (product, elevationDeg, far) => {
    const scan = radar.onScreen()
    return scan && products.near(scan, product, elevationDeg, far)
  },
  keysUpTo: (newest, count, signal) => keysUpTo(newest, count, { signal }),
  fetchScan: (key, signal) => fetchScan(key, { signal, cacheDir: scansFolder() }),
  decode: async (site, file, products, elevationDeg, far, signal, index) =>
    loopPool.work<'past'>({ kind: 'past', file, products, elevationDeg, far, elevM: (await siteOf(site)).elevM, ...(index ? { index } : {}) }, signal),
  fromFeed: (site, product, scanMs, elevationDeg) => (isGrid(product) ? products.grid(site, product, scanMs) : products.official(site, scanMs, product, elevationDeg, true)),
})
const motions = new MotionService({
  movements: (site, fromMs, toMs, signal) => fetchMovements(site, fromMs, toMs, { signal }),
  nowMs: () => clock.now(),
})
const satelliteReader = inWorkers(() => createSatelliteWorker({}))
const sky = new SkyService({
  image: (request, signal) => fetchSatellite(request, { signal, reader: satelliteReader, onReplyDate: learn }),
  flashes: (request, signal) => fetchFlashes(request, { signal, reader: satelliteReader, onReplyDate: learn }),
  siteOf,
  nowMs: () => clock.now(),
})
/** Everything that follows one radar. */
const services = [radar, live, liveReader, products, storms, loop, motions, sky]
let chosen: string | null = null

handle('sites:list', listSites)
handle('site:last', async () => {
  const saved = (await readJson(dataFile('settings.json'))) as { lastSite?: unknown } | null
  return isSiteId(saved?.lastSite) ? saved.lastSite : null
})
handle('site:select', async (id: unknown) => {
  if (!isSiteId(id)) throw new Error('Not a radar site id')
  if (id !== chosen) for (const service of services) service.stop()
  chosen = id
  for (const service of [radar, loop, storms, live]) service.select(id) // The page may only have reloaded.
  await updateJson(dataFile('settings.json'), { lastSite: id })
})
handle('disclaimer:accepted', async () => {
  const saved = (await readJson(dataFile('settings.json'))) as { disclaimerAccepted?: unknown } | null
  return saved?.disclaimerAccepted === true
})
handle('disclaimer:accept', () => updateJson(dataFile('settings.json'), { disclaimerAccepted: true }))
handle('view:load', async () => parseView(((await readJson(dataFile('settings.json'))) as { view?: unknown } | null)?.view))
handle('view:save', async (settings: unknown) => {
  const view = parseView(settings)
  if (!view) throw new Error('Not view settings')
  await updateJson(dataFile('settings.json'), { view })
})
// Rejects when the file is there but cannot be read right now. The page then keeps its hands off, because colors are written back whole.
handle('colors:load', async () => cleanColors(((await readJsonSurely(dataFile('settings.json'))) as { colors?: unknown } | null)?.colors))
// Whatever the page sends is cleaned first, so that the file never holds anything else.
handle('colors:save', async (colors: unknown) => updateJson(dataFile('settings.json'), { colors: cleanColors(colors) }))
// What the page sends is checked one value at a time, and only what is as it should be is taken over.
const kept = keptSettings(
  async () => ((await readJsonSurely(dataFile('settings.json'))) as { kept?: unknown } | null)?.kept,
  (all) => updateJson(dataFile('settings.json'), { kept: all }),
)
handle('kept:load', () => kept.load())
handle('kept:save', (change: unknown) => kept.save(change))
/** What the two dialogs for color table files offer. */
const COLOR_FILES = [{ name: 'Color tables', extensions: ['pal'] }, { name: 'All files', extensions: ['*'] }]
// Every failure of these two comes back as a sentence for the user. An error that is thrown would reach them as "Error invoking remote method".
handle('colors:open', async () => {
  const large = { error: 'That file is too large to be a color table.' }
  try {
    if (!page) return null
    const { canceled, filePaths: [path] } = await dialog.showOpenDialog(page, { title: 'Import a color table', properties: ['openFile'], filters: COLOR_FILES })
    if (canceled || !path) return null
    const about = await stat(path)
    // Opening a pipe or a device can wait forever, and neither holds a color table.
    if (!about.isFile()) return { error: 'That is not a file with a color table in it.' }
    if (about.size > MAX_COLOR_FILE_BYTES) return large
    const file = await open(path, 'r')
    try {
      // One byte more than the limit and never more, whatever size the file says it has.
      const bytes = new Uint8Array(MAX_COLOR_FILE_BYTES + 1)
      let held = 0
      while (held < bytes.length) {
        const { bytesRead } = await file.read(bytes, held, bytes.length - held)
        if (bytesRead === 0) break
        held += bytesRead
      }
      if (held > MAX_COLOR_FILE_BYTES) return large
      const text = decodeColorFile(bytes.subarray(0, held))
      return text.length > MAX_PAL_BYTES ? large : { name: basename(path), text }
    } finally {
      await file.close().catch(() => {})
    }
  } catch (error) {
    console.warn('Color table:', error)
    return { error: 'That file could not be read.' }
  }
})
handle('colors:export', async (name: unknown, text: unknown) => {
  try {
    const window = page
    if (typeof name !== 'string' || typeof text !== 'string' || text.length > MAX_PAL_BYTES || !window) return { error: 'These colors could not be made into a file.' }
    const { canceled, filePath } = await dialog.showSaveDialog(window, {
      title: 'Export a color table',
      defaultPath: join(app.getPath('documents'), colorFileName(name)),
      filters: COLOR_FILES,
      // Linux asks before it writes over a file only when it is told to. Windows and macOS always ask.
      properties: ['showOverwriteConfirmation'],
    })
    if (canceled || !filePath) return false
    const typed = basename(filePath)
    const named = withEnding(typed)
    if (named === typed) {
      await writeFile(filePath, text, 'utf8')
      return true
    }
    // The dialog asked about the name as it was typed, not about the one with the ending. So this asks before it writes over a file.
    const target = join(dirname(filePath), named)
    try {
      await writeFile(target, text, { encoding: 'utf8', flag: 'wx' })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      const { response } = await dialog.showMessageBox(window, { type: 'question', message: `"${named}" is already there. Replace it?`, buttons: ['Replace', 'Cancel'], defaultId: 1, cancelId: 1 })
      if (response !== 0) return false
      await writeFile(target, text, 'utf8')
    }
    return true
  } catch (error) {
    console.warn('Color table:', error)
    return { error: 'The file could not be saved there.' }
  }
})
handle('radar:product', async (scanId: unknown, tilt: unknown, product: unknown) => {
  if (typeof scanId !== 'string' || !Number.isInteger(tilt) || !isAsked(product)) throw new Error('Not a radar product')
  const scan = radar.onScreen()
  const at = scan?.id === scanId ? scan.tilts[tilt as number] : undefined
  return scan && at ? products.get(scan, at, product) : null
})
// The page names no folder: only the one for scans, inside this app's own data, can be looked at or emptied.
// What is too old or too much goes first, so that the page never counts scans that About says are not kept.
handle('scans:use', async () => trimCache(scansFolder()).then(() => cacheUse(scansFolder())))
handle('scans:clear', async () => clearCache(scansFolder(), app.getPath('userData')))
/** A process that draws for Chromium and keeps stopping makes for very slow frames, and the page cannot see it. */
let gpuCrashes = 0
app.on('child-process-gone', (_e, { type, reason }) => {
  if (type === 'GPU' && reason !== 'clean-exit') gpuCrashes++
})
/** What a system cannot tell must not take the rest of the answer with it. */
const orNull = <T>(ask: () => T): T | null => {
  try {
    return ask()
  } catch {
    return null
  }
}
// For the line for bug reports. A build for Intel processors also opens on an ARM chip, where it is translated and
// slow: only Electron can tell. All of it is read only, and none of it names the user, the computer or a file.
handle('system:info', async (): Promise<SystemInfo> => {
  const display = orNull(() => (page && !page.isDestroyed() ? screen.getDisplayMatching(page.getBounds()) : null))
  return {
    version: app.getVersion(), platform: process.platform, arch: process.arch, translated: app.runningUnderARM64Translation === true,
    os: process.getSystemVersion(), chip: orNull(() => cpus()[0]?.model.trim()) || null,
    screen: display && { scale: display.scaleFactor, refreshHz: display.displayFrequency },
    gpu: graphicsStatus(orNull(() => app.getGPUFeatureStatus())), gpuCrashes,
    // Only macOS tells how hot the computer is: elsewhere Electron has no such call.
    heat: process.platform === 'darwin' ? orNull(() => powerMonitor.getCurrentThermalState()) : null,
    onBattery: orNull(() => powerMonitor.isOnBatteryPower()),
  }
})
/** After the PC slept or was offline, the feeds have waited long enough. */
const lookNow = () => {
  for (const service of [radar, live, alerts, storms, tropical, buoys]) service.refresh()
}
// Only the page hears that the connection is back.
handle('net:online', async () => lookNow())
/** Set while a window waits for its page to finish saving. */
let closeNow: (() => void) | null = null
handle('page:saved', async () => closeNow?.())
handle('alerts:watch', async () => alerts.start())
handle('tropical:watch', async (on: unknown) => (on === true ? tropical.start() : tropical.stop()))
handle('buoys:watch', async (on: unknown) => (on === true ? buoys.start() : buoys.stop()))
const isWhen = (at: unknown): at is number | null => at === null || Number.isFinite(at)
/** An answer for the site before must never pass for one of this site. */
const isChosen = (site: unknown): site is string => isSiteId(site) && site === chosen
handle('sky:image', async (site: unknown, band: unknown, atMs: unknown) => {
  if (!isChosen(site) || !isBand(band) || !isWhen(atMs)) throw new Error('Not a satellite picture')
  return sky.image(site, band, atMs)
})
handle('sky:flashes', async (site: unknown, atMs: unknown) => {
  if (!isChosen(site) || !isWhen(atMs)) throw new Error('Not a time for lightning')
  return sky.flashes(site, atMs)
})
handle('loop:list', async (count: unknown) => {
  if (!Number.isInteger(count) || (count as number) < 2 || (count as number) > MAX_FRAMES) throw new Error('Not a loop length')
  return loop.list(count as number)
})
handle('loop:frame', async (id: unknown, product: unknown, elevationDeg: unknown, far: unknown) => {
  if (typeof id !== 'string' || !isAsked(product) || typeof elevationDeg !== 'number' || !(Math.abs(elevationDeg) <= 90) || typeof far !== 'boolean') {
    throw new Error('Not a loop frame')
  }
  return loop.frame(id, product, elevationDeg, far)
})
handle('loop:motion', async (id: unknown) => {
  if (typeof id !== 'string') throw new Error('Not a loop frame')
  return motions.at(loop.scan(id))
})

/** `place`: where the window was the last time. Null for the usual size, or as much of it as fits, in the middle of the free part of the main screen. */
function openWindow(place: WindowPlace | null): void {
  // Tests run without a window on screen. Offscreen keeps the page drawing at full speed.
  const isHidden = process.env['HOOKLINE_HIDDEN'] === '1'
  // A hidden window is on no screen, and the tests count on its size.
  const { maximized = false, ...bounds }: Partial<WindowPlace> = place ?? (isHidden ? USUAL_WINDOW : firstWindowPlace(screen.getPrimaryDisplay().workArea))
  const win = new BrowserWindow({
    ...bounds, minWidth: SMALLEST_WINDOW.width, minHeight: SMALLEST_WINDOW.height,
    backgroundColor: '#0d1114', title: 'Hookline', icon, autoHideMenuBar: true, show: false,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false, offscreen: isHidden,
    },
  })
  page = win
  // On a screen that is scaled differently from the main one, the size given above can come out wrong.
  if (place) win.setBounds(bounds)
  let placeTimer: ReturnType<typeof setTimeout> | undefined
  const writePlace = placeKeeper(place, (now) => updateJson(dataFile('settings.json'), { window: now }), (error) => console.warn('The place of the window could not be saved:', error))
  /** Saves where the window is, for the next start. A window that fills the screen keeps the place it had before. */
  const keepPlace = () => {
    clearTimeout(placeTimer)
    // Minimized, it is neither here nor there. What was saved before stays.
    if (win.isDestroyed() || win.isMinimized()) return
    writePlace({ ...win.getNormalBounds(), maximized: win.isMaximized() })
  }
  const placeChanged = () => {
    clearTimeout(placeTimer)
    placeTimer = setTimeout(keepPlace, PLACE_WAIT_MS)
  }
  win.on('resize', placeChanged)
  win.on('move', placeChanged)
  win.on('maximize', placeChanged)
  win.on('unmaximize', placeChanged)
  win.on('closed', () => {
    for (const service of [...services, alerts, tropical, buoys]) service.stop()
    chosen = null
    page = null
  })
  // A color changed a second before closing is still only in the page. The page gets a moment
  // to hand it over, and the window closes when it says so, or after the wait if it does not.
  let asked = false
  win.on('close', (event) => {
    if (!asked) keepPlace() // Before it is gone. Quitting waits for the write.
    if (asked || win.webContents.isDestroyed() || win.webContents.isCrashed()) return
    asked = true
    event.preventDefault()
    const limit = setTimeout(() => closeNow?.(), CLOSE_WAIT_MS)
    closeNow = () => {
      clearTimeout(limit)
      closeNow = null
      if (!win.isDestroyed()) win.destroy()
    }
    win.webContents.send('page:closing')
  })
  // The window of a test is never shown, so it is never maximized either: that would show it.
  if (!isHidden) win.once('ready-to-show', () => {
    if (maximized) win.maximize()
    win.show()
  })
  let lastCrash = -Infinity
  win.webContents.on('render-process-gone', (_e, { reason }) => {
    if (reason === 'clean-exit') return
    console.error('The page stopped:', reason)
    if (performance.now() - lastCrash > RELOAD_GAP_MS) {
      lastCrash = performance.now()
      win.webContents.reload()
    } else {
      void dialog.showMessageBox(win, { type: 'error', title: 'Hookline', message: 'The radar window keeps crashing.', detail: 'Close Hookline and open it again.' })
    }
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(({ url }) => {
    const link = URL.canParse(url) ? new URL(url) : null
    if (link?.protocol === 'https:' && LINK_HOSTS.includes(link.hostname)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  void win.loadURL(DEV_URL ?? `${ORIGIN}/index.html`)
}

app.on('second-instance', () => {
  if (page?.isMinimized()) page.restore()
  page?.focus()
})
/** For "About Hookline" in the menu bar of a Mac: the page opens its own About, which has the credits and the line for bug reports. */
const openAbout = () => {
  if (page?.isMinimized()) page.restore()
  tell('about:open', null)
}
void app.whenReady().then(async () => {
  if (!isOnlyCopy) return
  // The page is dark whatever the system is set to. This makes what is around it dark too: on a Mac what the
  // system draws, such as the menus and the frame of the window, and on Windows and Linux what Electron draws,
  // such as its menus (Electron's documentation of nativeTheme.themeSource). File dialogs are not named there
  // and were not looked at. On Windows and Linux the system draws them, so they may stay as the system is set.
  nativeTheme.themeSource = 'dark'
  const menu = menuTemplate(process.platform, app.isPackaged, openAbout)
  if (menu) Menu.setApplicationMenu(Menu.buildFromTemplate(menu))
  protocol.handle('app', servePage)
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, done) => done(false))
  session.defaultSession.webRequest.onBeforeRequest((details, done) => done({ cancel: !pageMayLoad(details.url) }))
  powerMonitor.on('suspend', () => awake.suspend())
  powerMonitor.on('resume', () => {
    awake.resume() // First, so that the warnings are told the right time.
    lookNow()
  })
  const saved = (await readJson(dataFile('settings.json'))) as { window?: unknown } | null
  // The part of each screen that windows may use, without the taskbar or the dock.
  openWindow(windowPlace(saved?.window, screen.getAllDisplays().map((display) => display.workArea)))
  // Scans are otherwise only removed when another one is saved, which may be days away or never.
  void trimCache(scansFolder())
})
// Hookline has one window, and closing it quits the app on every system. On macOS, where apps usually stay
// open without a window, that is deliberate for now: staying open needs a way to bring the window back.
app.on('window-all-closed', () => {
  for (const p of [pool, livePool, loopPool]) p.close()
  app.quit()
})
// What was changed a moment before quitting, such as a color or the place of the window, is still on its way
// to the disk. This comes on every way of quitting the app itself, and Cmd+Q on a Mac can skip
// 'window-all-closed'. It does not come when Windows shuts down, restarts or logs the user out.
app.on('will-quit', quitAfterWrites(settled, () => app.quit(), QUIT_WAIT_MS))
