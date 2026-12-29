import { GPUInitializationError, type Map as MapView } from 'maplibre-gl'
import { alertsAt, type Alert } from '../core/alerts'
import { ageLevel, formatAge } from '../core/age'
import { cleanColors, isUsual, paletteFor, paletteOf, warningColorOf } from '../core/color-settings'
import { beamHeight, clockRange, clockTime, distance, USUAL_UNITS, type Units } from '../core/format'
import { rangeAzimuth } from '../core/geometry'
import { SLOT_OF } from '../core/palettes'
import { whyNot } from '../core/products/available'
import { describeLimit, describeReading, describeSimply, infoOf } from '../core/products/catalog'
import { stormRelative } from '../core/products/derive'
import { AVERAGE, chosenMotion, describeLost, describeNone, describeTaken, followedBack, scanMotion, type Motion, type MotionChoice, type ScanMotion } from '../core/products/motion'
import { sampleGrid, sampleSweep } from '../core/sample'
import { sampleSatellite } from '../core/fixed-grid'
import { BANDS, describeSatellite } from '../core/satellite-colors'
import { SteadyTime } from '../core/steady-time'
import { buildAzimuthIndex } from '../core/sweep-texture'
import type { Asked, MomentSweep, Product } from '../core/types'
import type { Answer, HooklineApi, Picture, RadarStatus, ScanInfo, Site } from '../shared/api'
import { FIRST_KEPT } from '../shared/kept'
import { drawAlerts } from './alert-layer'
import { createAlertPanel } from './alert-panel'
import { drawBuoys } from './buoy-layer'
import { createBuoyPanel } from './buoy-panel'
import { createCard } from './card'
import { drawCoast } from './coast-layer'
import { createColorStore } from './color-store'
import { createColorsPanel } from './colors-panel'
import { createControls } from './controls'
import { showDisclaimer } from './disclaimer'
import { isEmpty } from './empty'
import { drawFlashes } from './flash-layer'
import { createKeptStore } from './kept-store'
import { createLayersMenu } from './layers-menu'
import { drawLegend } from './legend'
import { createLoopBar } from './loop-bar'
import { createMap } from './map'
import { createPanes } from './panes'
import { PastMotions } from './past-motions'
import { LivePictures } from './pictures'
import { Player } from './player'
import { placePopups } from './popups'
import { RadarLayer } from './radar-layer'
import { keepIfSame } from './same-picture'
import { watchSavedScans } from './saved-scans'
import { SatelliteLayer, addSatellite } from './satellite-layer'
import { Sky, type SkyLook } from './sky'
import { createSiteSearch } from './site-search'
import { drawSites, isMarked, nearest, onMapPicked } from './sites'
import { drawStorms } from './storm-layer'
import { createStormPanel } from './storm-panel'
import { watchSystem } from './system'
import { fitTilt, reasonWords, type WantedTilt } from './tilt-choice'
import { drawTropical } from './tropical-layer'
import { createTropicalPanel } from './tropical-panel'
import { readView, shownProducts, withPanes, withProduct, type PaneCount } from './view'

declare global {
  interface Window { hookline: HooklineApi }
}

/** With its margins. See `.panel` in style.css. */
const PANEL_WIDTH = 366
/** How long the picture before may stay while a chosen one is on its way. */
const PATIENCE_MS = 500
const SITE_ZOOM = 7
const FADE_MS = 30_000
const FIRST_RETRY_MS = 5000
/** How often saved colors that could not be read are asked for again. */
const READ_AGAIN_MS = 5000
const MAX_RETRY_MS = 60_000
/** On a map that has no radar yet. The circles are the radars. */
const CHOOSE_A_RADAR = 'Click a circle to choose a radar.'

const el = <T extends HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`)!

function notify(text: string, level: 'info' | 'alarm' = 'info'): void {
  if (el('notice').textContent !== text) el('notice').textContent = text // Not read out again each time.
  el('notice').hidden = text === ''
  el('notice').dataset['level'] = level
}

/** Waits, but not past the moment the PC gets its connection back. */
const pause = (ms: number) =>
  new Promise<void>((done) => {
    const finish = () => {
      clearTimeout(timer)
      removeEventListener('online', finish)
      done()
    }
    const timer = setTimeout(finish, ms)
    addEventListener('online', finish)
  })

async function loadSites(): Promise<Site[]> {
  for (let wait = FIRST_RETRY_MS; ; wait = Math.min(wait * 2, MAX_RETRY_MS)) {
    try {
      const sites = await window.hookline.listSites()
      notify('')
      return sites
    } catch (error) {
      console.warn(error)
      notify('Could not load the list of radars. Trying again shortly.', 'alarm')
      await pause(wait)
    }
  }
}

/** For the headings of several maps, where there is little room. See MAKERS. */
const SHORT_MAKERS = { measured: 'Measured', hookline: 'Hookline estimate', radar: 'Radar software', mrms: 'NOAA MRMS' }

/** What one map shows. */
interface OnScreen {
  scanId: string
  product: Product
  /** As it came, before storm movement was taken out. */
  source: Picture
  /** The storm movement that was taken out, whose it is, and the movements of that scan. */
  motion: Motion | null
  by: MotionChoice
  among: ScanMotion | null
  picture: Picture
  /** With the antenna's height from the scan itself. */
  site: Site
  beams: Uint16Array
}

/** The page makes storm-relative velocity itself. */
const sourceOf = (product: Product): Asked => (product === 'SRV' ? 'CLEAN' : product)
const timeOf = (picture: Picture) => ('grid' in picture ? picture.grid.timeMs : picture.sweep.startMs)

/** Saves what the page has not saved yet. The window waits for it before it closes. */
let unsaved: () => Promise<void> = async () => {}

async function start(): Promise<void> {
  // From the very start, so that a window that is closed early does not wait for an answer in vain.
  window.hookline.onClosing(() => void unsaved().catch(() => {}).finally(() => window.hookline.savedForClosing()))
  await showDisclaimer(window.hookline)
  const about = document.querySelector<HTMLDialogElement>('#about')!
  el('about-open').addEventListener('click', () => {
    about.showModal()
    about.scrollTop = 0 // The focus goes to the button at the end.
  })
  // "About Hookline" in the menu bar of a Mac presses the same button, so that the two cannot come to differ.
  window.hookline.onAbout(() => about.open || el('about-open').click())

  let view = readView(await window.hookline.loadView().catch((error) => {
    console.warn('The saved view could not be read:', error)
    return null
  }))
  // Colors that cannot be read must never keep the radar from showing. They must not be written
  // over either: colors are saved whole, so a save made now would wipe the palettes in the file.
  const readColors = () => window.hookline.loadColors().then(cleanColors)
  const savedColors = await readColors().catch((error) => {
    console.warn('The saved colors could not be read:', error)
    return null
  })
  const colors = createColorStore(savedColors ?? cleanColors(null), (settings) => window.hookline.saveColors(settings), (error) => console.warn('The colors could not be saved:', error))
  if (!savedColors) {
    colors.hold('Your saved colors could not be read yet. Colors changed now will not be kept.')
    const again = setInterval(() => void readColors().then((read) => {
      clearInterval(again)
      colors.adopt(read)
      colors.hold(null)
    }, () => {}), READ_AGAIN_MS)
  }
  // What else was set the last time. When it cannot be read, a first start's values are used and nothing on disk is touched: only what the user changes is written.
  // The map goes to a place by itself at a start, so its place is not written before the file could be read. See the end of this function.
  let keptRead = true
  const kept = createKeptStore(await window.hookline.loadKept().catch((error) => {
    console.warn('What was set the last time could not be read:', error)
    keptRead = false
    return FIRST_KEPT
  }), (change) => window.hookline.saveKept(change), (error) => console.warn('What was set could not be saved:', error))
  unsaved = async () => void (await Promise.all([colors.flush(), kept.flush()]))
  const warningColor = (kind: Alert['kind']) => warningColorOf(colors.get(), kind)
  let sites: Site[] = []
  let site: Site | null = null
  let scan: ScanInfo | null = null
  /** Stays when the scan itself is no longer held. */
  let newestId: string | null = null
  let wanted: WantedTilt = kept.get().tilt
  let tilt = -1
  /** The product of each map, and what has to be asked for to draw them. */
  let products = shownProducts(view)
  let asks: Asked[] = []
  /** The map that the product buttons change. */
  let active = 0
  let shown: (OnScreen | null)[] = []
  /** The choice that the picture or sentence on each map belongs to. Null while it has to make way for another. */
  let settled: (string | null)[] = []
  /** How the storms move at the newest scan, and whether the radar has reported yet. */
  let motion: ScanMotion | null = null
  /** Whose movement wind inside storms takes out. Chosen under Storms, and not saved. */
  let taking: MotionChoice = AVERAGE
  let stormsKnown = false
  /** Why there is no storm report at all. */
  let stormTrouble: string | null = null
  let relative: { clean: MomentSweep; motion: Motion; sweep: MomentSweep } | null = null
  let feedTime: SteadyTime | null = null
  /** What the legend was last drawn for. */
  let legendOf: (Picture | null | undefined)[] = []
  let patience: ReturnType<typeof setTimeout> | undefined
  let choseMs = 0
  /** Several maps are being drawn in one go. */
  let drawingAll = false

  placePopups()
  const stage = document.querySelector<HTMLElement>('#map')!
  const panes = createPanes({
    stage, view: document.querySelector<HTMLElement>('#view')!,
    picked: (pane) => {
      if (pane === active) return
      active = pane
      refresh()
      showAge()
      showReadout()
    },
    pointed: showReadout,
  })
  panes.build(view.panes)
  /** Several maps are smaller, so they show the same ground from farther away. */
  const zoomOut = () => Math.log2(Math.min(panes.size().width, panes.size().height) / Math.min(stage.clientWidth, stage.clientHeight))

  const radar = new RadarLayer()
  radar.split(panes.canvases())
  let outlines: { alerts: Alert[]; selected: string | null } = { alerts: [], selected: null }
  let redrawStorms = () => {}
  let redrawTropical = () => {}
  let redrawBuoys = () => {}
  const satellite = new SatelliteLayer()
  let overhead: SkyLook = { image: null, flashes: [], problem: null }
  let flashesOf = ''
  const install = (map: MapView) => {
    if (sites.length > 0) drawSites(map, sites, site?.id ?? null)
    // The radar and the satellite first, so that the inside of a cone can go between them.
    radar.addTo(map)
    addSatellite(map, satellite)
    redrawBuoys()
    redrawTropical()
    drawAlerts(map, outlines.alerts, outlines.selected, warningColor)
    redrawStorms()
    radar.addTo(map)
    drawCoast(map, overhead.image !== null)
    flashesOf = ''
    drawSky()
  }
  const map = createMap(document.querySelector<HTMLElement>('#view')!, zoomOut(), install, (problem) => {
    if (el('map-notice').textContent !== (problem ?? '')) el('map-notice').textContent = problem ?? ''
    el('map-notice').hidden = problem === null
  })
  watchSavedScans({ use: () => window.hookline.savedScans(), clear: () => window.hookline.clearSavedScans(), line: el('about-scans'), button: el<HTMLButtonElement>('scans-clear'), opener: el('about-open') })
  watchSystem(map, { info: () => window.hookline.systemInfo(), notice: el('system-notice'), line: el('about-system'), opener: el('about-open') })
  const storms = createStormPanel({
    panel: el('storms'), button: el('storms-open'), notice: el('storm-notice'),
    changed: (some, parts, selected, simple) => {
      redrawStorms = () => drawStorms(map, some, parts, selected, simple)
      redrawStorms()
      radar.addTo(map)
    },
    // Moved aside, so that the panel does not cover it. Several maps have no room for that.
    goTo: ({ lon, lat }) => void map.easeTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 8 + zoomOut()), offset: [view.panes === 1 ? -PANEL_WIDTH / 2 : 0, 0] }),
    opened: () => { warnings.close(); colorsPanel.close(); tropical.close(); buoys.close() },
    parts: kept.get().stormParts, switched: (stormParts) => kept.set({ stormParts }),
    radar: () => site,
    movement: (next) => {
      taking = next
      askMotions()
      drawAll()
      showLoop()
    },
  })
  const warnings = createAlertPanel({
    opened: () => { storms.close(); colorsPanel.close(); tropical.close(); buoys.close() },
    color: warningColor,
    hidden: kept.get().hiddenKinds, hid: (hiddenKinds) => kept.set({ hiddenKinds }),
    panel: el('alerts'), button: el('alerts-open'), notice: el('alert-notice'),
    changed: (alerts, selected) => {
      outlines = { alerts, selected }
      drawAlerts(map, alerts, selected, warningColor)
      radar.addTo(map)
    },
    goTo: ({ rings }) => {
      showWhole(rings.flat(), 9)
    },
  })
  const showCard = createCard((product) => isUsual(colors.get(), SLOT_OF[product]), () => unitsNow().distance)
  const showControls = createControls({
    product: (product) => {
      view = withProduct(view, active, product)
      products = products.with(active, product)
      changeView()
    },
    tilt: (index) => {
      const { elevationDeg, far = false } = scan!.tilts[index]!
      wanted = { elevationDeg, far }
      kept.set({ tilt: wanted })
      choseMs = performance.now()
      refresh()
    },
    simple: (simple) => {
      legendOf = [] // The simple view words its color bar differently.
      view = { ...view, simple }
      products = shownProducts(view)
      changeView()
      showTimes()
      showReadout() // A picture that stays is not put on its map again, and each view words its reading in its own units.
    },
    utc: (utc) => {
      view = { ...view, utc }
      changeView()
      showTimes()
    },
    units: (units) => {
      legendOf = [] // The color bars of wind are in the unit of speeds.
      view = { ...view, units }
      changeView()
      showReadout()
    },
    panes: setPanes,
  })

  const showLayers = createLayersMenu({
    palette: (band) => paletteOf(colors.get(), `sat-${band}`),
    satellite: (band) => {
      view = { ...view, satellite: band }
      changeView()
    },
    lightning: (lightning) => {
      view = { ...view, lightning }
      changeView()
    },
    tropical: (on) => {
      view = { ...view, tropical: on }
      changeView()
    },
    buoys: (on) => {
      view = { ...view, buoys: on }
      changeView()
    },
  })
  const tropical = createTropicalPanel({
    panel: el('hurricanes'), notice: el('tropical-notice'), list: el('tropical-now'),
    changed: (some, look) => {
      redrawTropical = () => drawTropical(map, some, look)
      redrawTropical()
      radar.addTo(map)
    },
    goTo: ({ lon, lat, forecast }) => showWhole([[lon, lat], ...(forecast?.cone.flat(2) ?? [])], 7),
    opened: () => { storms.close(); warnings.close(); colorsPanel.close(); buoys.close(); document.querySelector<HTMLElement>('#layers')!.hidePopover() },
  })
  let watching = false
  /** Hurricanes are only asked for while they are shown. */
  function watchTropical(): void {
    tropical.setLook({ utc: inUtc(), unit: unitsNow().speed, simple: view.simple })
    if (view.tropical === watching) return
    watching = view.tropical
    tropical.setOn(watching)
    window.hookline.watchTropical(watching).catch((error) => console.error(error))
  }
  const buoys = createBuoyPanel({
    panel: el('buoy-panel'), notice: el('buoy-notice'), about: el('buoys-now'),
    changed: (some, look) => {
      redrawBuoys = () => drawBuoys(map, some, look)
      redrawBuoys()
      radar.addTo(map)
    },
    opened: () => { storms.close(); warnings.close(); colorsPanel.close(); tropical.close() },
  })
  let watchingBuoys = false
  /** Buoys are only asked for while they are shown. */
  function watchBuoys(): void {
    buoys.setLook({ utc: inUtc(), units: unitsNow(), simple: view.simple })
    if (view.buoys === watchingBuoys) return
    watchingBuoys = view.buoys
    buoys.setOn(watchingBuoys)
    window.hookline.watchBuoys(watchingBuoys).catch((error) => console.error(error))
  }
  const sky = new Sky({
    image: (id, band, atMs) => window.hookline.getSatellite(id, band, atMs),
    flashes: (id, atMs) => window.hookline.getFlashes(id, atMs),
    changed: drawSky,
    nowMs: skyNow,
  })

  const live = new LivePictures({
    ask: (scanId, index, product) => window.hookline.getProduct(scanId, index, product),
    got: (product) => {
      if (showsNewest()) products.forEach((p, i) => sourceOf(p) === product && drawPane(i))
    },
    failed: (product) => products.forEach((p, i) => {
      if (!showsNewest() || sourceOf(p) !== product || settled[i] === choiceOf(p)) return
      blank(i, 'Could not load this picture. Trying again.')
      settled[i] = choiceOf(p)
    }),
    gone: (scanId) => {
      if (scan?.id === scanId) scan = null // No longer held. Draw it if it is reported again.
    },
  })
  const pastMotions = new PastMotions<ScanMotion>({
    ask: (scanId) => window.hookline.getMotion(scanId),
    changed: (scanId) => {
      // A chosen storm is followed back through the scans in between, so any of them can be what the scan on screen waits for.
      if (scanId === player.at || taking.by === 'storm') drawAll()
      showLoop()
    },
  })
  const player: Player = new Player({
    list: (count) => window.hookline.listFrames(count),
    load: (id, product, elevationDeg, far) => window.hookline.getFrame(id, product, elevationDeg, far),
    show: drawAll,
    waits: (id) => id !== newestId && needsMotion() && pastMotions.of(id) === undefined && !(products.length > 1 && pastMotions.failed(id)),
    live: () => {
      if (player.following) {
        // The past must not stay under the sky of now.
        products.forEach((_, i) => { if (shown[i]?.scanId !== newestId) settled[i] = null })
        startPatience()
      }
      askLive()
      drawAll()
    },
    changed: () => {
      askLive()
      askMotions()
      placeStorms()
      showAge()
      showLoop()
    },
  }, kept.get())
  const showLoop = createLoopBar(document.querySelector<HTMLElement>('#loop')!, () => player, (choice) => kept.set(choice), inUtc)
  const colorsPanel = createColorsPanel({
    panel: el('colors'), button: el('colors-open'), store: colors,
    look: () => ({ product: products[active]!, simple: view.simple, satellite: view.satellite, others: products.filter((_, i) => i !== active), unit: unitsNow().speed }),
    openFile: async () => {
      const file = await window.hookline.openColorFile()
      if (file && 'error' in file) throw new Error(file.error)
      return file
    },
    saveFile: async (name, text) => {
      const saved = await window.hookline.saveColorFile(name, text)
      if (typeof saved === 'object') throw new Error(saved.error)
      return saved
    },
    opened: () => { storms.close(); warnings.close(); tropical.close(); buoys.close() },
  })
  // Every color on screen follows the store: the map, the bar that explains it, the outlines and the lists.
  // Only what changed is done again, because a drag in a color picker changes the colors many times a second.
  let colorsBefore: ReturnType<typeof colors.get> | null = null
  colors.watch(() => {
    const [was, now] = [colorsBefore, colors.get()]
    colorsBefore = now
    if (was === now) return
    const palettes = !was || was.slots !== now.slots || was.saved !== now.saved
    if (palettes || was?.opacity !== now.opacity) radar.setColors((product) => paletteFor(now, product), now.opacity)
    if (!was || was.warnings !== now.warnings) {
      drawAlerts(map, outlines.alerts, outlines.selected, warningColor)
      warnings.recolor()
    }
    if (!palettes) return
    satellite.setColors((band) => paletteOf(now, `sat-${band}`))
    legendOf = []
    showLayers(view)
    describe()
  })
  refresh()

  window.hookline.onStorms((status) => {
    if (status.site !== site?.id) return
    storms.receive(status)
    const next = scanMotion(status.storms.map((s) => s.movement), status.storms.map((s) => s.id))
    if (JSON.stringify(next) !== JSON.stringify(motion)) motion = next
    stormsKnown = !status.loading
    stormTrouble = status.timeMs === null ? status.problem : null
    drawAll()
  })
  window.hookline.onTropical((status) => { if (view.tropical) tropical.receive(status) })
  window.hookline.onBuoys((status) => { if (view.buoys) buoys.receive(status) })
  window.hookline.onAlerts((status) => warnings.receive(status))
  createSiteSearch({
    sites: () => sites,
    near: () => ({ lat: map.getCenter().lat, lon: map.getCenter().lng }),
    chosen: (picked) => {
      choose(picked)
      // A typed radar can be anywhere. The map goes there, unless the radar is already on it.
      if (!map.getBounds().contains([picked.lon, picked.lat])) map.jumpTo({ center: [picked.lon, picked.lat], zoom: SITE_ZOOM + zoomOut() })
    },
  })
  window.hookline.watchAlerts().catch((error) => console.error(error))
  const [listed, last] = await Promise.all([loadSites(), window.hookline.lastSite()])
  sites = listed
  install(map)
  onMapPicked(map, () => sites.filter((s) => isMarked(s, site?.id ?? null, map.getZoom())), {
    site: (picked) => choose(picked),
    place: (lon, lat, point) => {
      const storm = nearest(map, storms.drawn(), point)
      if (storm) return storms.pick(storm)
      const hurricane = nearest(map, tropical.drawn(), point)
      if (hurricane) return tropical.pick(hurricane.id)
      const buoy = nearest(map, buoys.drawn(map.getZoom()), point)
      if (buoy) return buoys.pick(buoy.id)
      const here = alertsAt(warnings.shown(), lon, lat)
      if (here.length > 0) warnings.pick(here)
    },
    holds: (lon, lat, point) => nearest(map, storms.drawn(), point) !== null || nearest(map, tropical.drawn(), point) !== null || nearest(map, buoys.drawn(map.getZoom()), point) !== null || alertsAt(warnings.shown(), lon, lat).length > 0,
  })

  /** Moves the map so that all of these places are on it, beside the open panel. */
  function showWhole(points: readonly (readonly [number, number])[], maxZoom: number): void {
    if (points.length === 0) return
    const [lons, lats] = [points.map((p) => p[0]), points.map((p) => p[1])]
    const padding = view.panes === 1 ? { top: 90, bottom: 90, left: 90, right: 400 } : 20
    map.fitBounds([Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)], { padding, maxZoom })
  }

  /** Storms belong to the newest scan, so they are only shown on that one. */
  function placeStorms(): void {
    const past = player.cycling || isPast()
    storms.setLooping(past)
    warnings.setPast(past)
    tropical.setPast(past)
    buoys.setPast(past)
  }
  /** While a new scan is on its way to the screen, the one before it still counts as the newest. */
  function isPast(): boolean {
    const id = shown.find((s) => s)?.scanId ?? player.at
    return id !== null && !player.following && id !== newestId
  }
  function showsNewest(): boolean {
    return player.following || player.here?.live === true
  }
  /** What someone chose for a map. A new scan does not change it. */
  function choiceOf(product: Product): string {
    return infoOf(product).per === 'tilt' ? `${product}|${wanted.elevationDeg}|${wanted.far}` : product
  }
  function nameOf(product: Product): string {
    return infoOf(product)[view.simple ? 'plain' : 'name']
  }
  /** The units of speeds and distances. The simple view always has miles and miles per hour. */
  function unitsNow(): Units {
    return view.simple ? USUAL_UNITS : view.units
  }
  /** Whether times are written in UTC. The simple view always has the time of this computer. */
  function inUtc(): boolean {
    return view.utc && !view.simple
  }
  /** The times that `refresh` does not write again: the one in the strip and the one of the loop mark. */
  function showTimes(): void {
    showAge()
    showLoop()
  }

  function changeView(): void {
    window.hookline.saveView(view).catch((error) => console.warn('The view could not be saved:', error))
    choseMs = performance.now()
    refresh()
  }

  function setPanes(count: PaneCount): void {
    if (count === view.panes) return
    const before = zoomOut()
    view = withPanes(view, count)
    products = shownProducts(view)
    active = Math.min(active, count - 1)
    shown = []
    settled = []
    legendOf = []
    radar.clear()
    panes.build(count)
    radar.split(panes.canvases())
    map.resize()
    map.jumpTo({ zoom: map.getZoom() + zoomOut() - before })
    changeView()
    showReadout()
  }

  /** Brings everything in line with the scan, the products and the tilt. Asks for what is missing. */
  function refresh(): void {
    tilt = scan ? fitTilt(scan, products, wanted) : -1
    document.body.dataset['simple'] = String(view.simple)
    showControls({ view, products, active, scan, tilt })
    showLayers(view)
    watchTropical()
    watchBuoys()
    storms.setSimple(view.simple)
    storms.setUtc(inUtc())
    storms.setUnits(unitsNow())
    warnings.setUtc(inUtc())
    warnings.setDistanceUnit(unitsNow().distance)
    storms.setRelative(products.includes('SRV'))
    colorsPanel.refresh()
    if (scan && tilt >= 0) {
      const { site: id, tilts } = scan
      const { elevationDeg, far = false } = tilts[tilt]!
      asks = [...new Set(products.filter((p) => whyNot(p, id, tilt, tilts) === null).map(sourceOf))]
      player.setView({ products: asks, elevationDeg, far })
      askLive()
      startPatience()
    }
    askMotions()
    drawAll()
    drawSky()
    describe()
  }

  function askLive(): void {
    // The loop loads its own pictures, but none of a scan that is still being made.
    if (scan && tilt >= 0) live.want(scan.id, tilt, player.following || scan.live ? asks : [])
  }

  function needsMotion(): boolean {
    return scan !== null && taking.by !== 'typed' && products.includes('SRV') && whyNot('SRV', scan.site, tilt, scan.tilts) === null
  }

  /** For wind inside storms. All scans of the loop ahead of time, so that it plays without gaps. */
  function askMotions(): void {
    const past = needsMotion() ? player.frames.filter((f) => !f.live && f.id !== newestId).map((f) => f.id).reverse() : []
    pastMotions.want(past.sort((a, b) => Number(b === player.at) - Number(a === player.at)))
  }

  /** A picture or sentence that is not what was chosen must not stay long. */
  function startPatience(): void {
    clearTimeout(patience)
    patience = setTimeout(() => {
      patience = undefined
      products.forEach((p, i) => { if (settled[i] !== choiceOf(p)) blank(i, 'Loading') })
    }, PATIENCE_MS)
  }

  /** Every map is described once at the end, not once more for each map that got a picture. */
  function drawAll(): void {
    drawingAll = true
    try {
      products.forEach((_, i) => drawPane(i))
    } finally {
      drawingAll = false
    }
    describe()
  }

  function drawPane(i: number): void {
    // Not before the circles are there to click.
    if (!site) return panes.say(i, sites.length > 0 ? CHOOSE_A_RADAR : null)
    const product = products[i]!
    const why = scan && whyNot(product, scan.site, tilt, scan.tilts)
    if (why) {
      blank(i, `${nameOf(product)}: ${reasonWords(why, view.simple).toLowerCase()}.`)
      settled[i] = choiceOf(product)
      return
    }
    if (showsNewest()) {
      const answer = live.answer(sourceOf(product))
      if (answer && scan) put(i, scan.id, answer, String(tilt))
      return
    }
    const frame = player.here
    const picture = frame?.pictures.get(sourceOf(product))
    const none = frame?.whys.get(sourceOf(product)) ?? `There is no such picture for this scan${frame?.early.has(sourceOf(product)) ? ' yet' : ''}.`
    if (frame && picture !== undefined) put(i, frame.id, picture ? { picture } : { none }, 'loop')
    else if (frame && (shown[i]?.scanId !== frame.id || settled[i] !== choiceOf(product))) {
      if (!player.failed(frame.id, sourceOf(product))) return makeWay(i) // Other maps may show this scan already.
      blank(i, 'Could not load this picture. Trying again.')
      settled[i] = choiceOf(product)
    }
  }

  /** What is on this map belongs to another scan. It may stay a moment, while the right one is on its way. */
  function makeWay(i: number): void {
    settled[i] = null
    if (patience === undefined) startPatience()
  }

  /** Puts an answer on a map. */
  function put(i: number, scanId: string, answer: Answer, how: string): void {
    const product = products[i]!
    settled[i] = choiceOf(product)
    if ('none' in answer) return blank(i, answer.none)
    const old = shown[i]
    // While the radar is scanning, each circle it finishes brings every picture again. One that has not changed stays as it is.
    const source = keepIfSame(old?.product === product ? old.source : null, answer.picture)
    let used: Motion | null = null
    let among: ScanMotion | null = null
    if (product === 'SRV' && taking.by === 'typed') used = taking.motion
    else if (product === 'SRV') {
      // Each scan with the movement of its own time.
      const found = scanId === newestId ? motion : pastMotions.of(scanId)
      if (!found && scanId === newestId) {
        return blank(i, stormTrouble ?? (stormsKnown ? 'The radar gives no storm movement right now, so this picture cannot be made.' : 'Waiting for the movement of the storms.'))
      }
      if (found === null) return blank(i, 'The radar gave no storm movement for this scan, so this picture cannot be made.')
      if (!found) {
        // It was the newest scan until now. Only a picture made with the movement that is chosen now may stay.
        if (old?.scanId === scanId && old.product === product && old.by === taking) return
        if (pastMotions.failed(scanId)) return blank(i, 'Could not load the movement of the storms. Trying again.')
        return makeWay(i)
      }
      among = found
      used = chosenMotion(taking, found)
      // The chosen storm has none in this scan. No other movement stands in for it.
      if (!used) return blank(i, describeNone(taking, view.simple, scanId === newestId))
      // Nor does the movement of an earlier storm with the same code.
      const same = taking.by !== 'storm' || scanId === newestId || followedBack(taking.id, scansSince(scanId).map((id) => pastMotions.of(id)))
      if (same === false) return blank(i, describeLost(taking, view.simple))
      if (same === undefined) {
        if (scansSince(scanId).some((id) => pastMotions.failed(id))) return blank(i, 'Could not load the movement of the storms. Trying again.')
        return makeWay(i)
      }
    }
    // A movement that has not changed keeps its picture.
    if (used && old?.motion && old.motion.fromDeg === used.fromDeg && old.motion.ms === used.ms) used = old.motion
    const label = `${scanId}|${product}|${how}`
    if (old && old.source === source && old.product === product && old.motion === used) {
      // The same picture, in a scan that has grown by a circle, or with the same movement from someone else.
      if (old.scanId !== scanId || old.by !== taking || old.among !== among) {
        shown[i] = { ...old, scanId, by: taking, among }
        describe()
      }
      return mark(i, label)
    }
    const picture = used && 'sweep' in source ? { ...source, sweep: withoutMovement(source.sweep, used) } : source
    const placed = { ...site!, elevM: ('sweep' in picture ? picture.antennaM : undefined) ?? site!.elevM }
    const beams = 'sweep' in picture ? buildAzimuthIndex(picture.sweep.azimuthsDeg, picture.sweep.azWidthDeg) : new Uint16Array()
    shown[i] = { scanId, product, source, motion: used, by: taking, among, picture, site: placed, beams }
    radar.show(i, 'grid' in picture ? picture : { site: placed, sweep: picture.sweep })
    panes.say(i, isEmpty(picture) ? 'Nothing to show here right now.' : null)
    if (i === active) {
      placeStorms()
      showAge()
      showReadout()
    }
    describe()
    map.once('render', () => {
      mark(i, label)
      if (i === active) document.body.dataset['drawMs'] = (performance.now() - choseMs).toFixed(1)
    })
  }

  /** The past scans after this one, newest first. A chosen storm is followed back through them. */
  function scansSince(scanId: string): string[] {
    const past = player.frames.filter((f) => !f.live && f.id !== newestId).map((f) => f.id)
    return past.includes(scanId) ? past.slice(past.indexOf(scanId) + 1).reverse() : []
  }

  function mark(i: number, label: string): void {
    if (i < products.length) panes.mark(i, label)
    if (i === active) document.body.dataset['drawn'] = label
  }

  /** Two maps can show it, and it is worked out only once. */
  function withoutMovement(clean: MomentSweep, by: Motion): MomentSweep {
    if (relative?.clean !== clean || relative.motion !== by) relative = { clean, motion: by, sweep: stormRelative(clean, by) }
    return relative.sweep
  }

  /** A sentence instead of a picture. */
  function blank(i: number, text: string): void {
    shown[i] = null
    radar.show(i, null)
    panes.say(i, text)
    mark(i, 'none')
    describe()
    if (i !== active) return
    showAge()
    showReadout()
  }

  /** Names, times and makers, and the colors of the active map. */
  function describe(): void {
    if (drawingAll) return // See drawAll.
    const under = overhead.image
    const now = skyNow()
    const utc = inUtc()
    const over = under && `over ${BANDS[under.band].name.toLowerCase()} ${clockTime(under.startMs, now, { utc })}`
    const past = isPast()
    products.forEach((product, i) => {
      const s = shown[i]
      const since = s && 'sweep' in s.picture ? s.picture.sweep.sinceMs : undefined
      const when = s && clockRange(since ?? timeOf(s.picture), timeOf(s.picture), now, { utc })
      const old = s ? now - timeOf(s.picture) : 0
      // The strip below only speaks of the active map.
      const late = products.length > 1 && feedTime && !past && settled[i] === choiceOf(product) && ageLevel(old) === 'stale' ? `STALE: ${formatAge(old)}` : ''
      // The full view has it as the radar reports it: where the storms come from, in degrees.
      const moved = s?.motion ? `storm movement taken out: ${describeTaken(s.by, s.motion, s.among, view.simple, view.units.speed)}` : null
      panes.head(i, { name: nameOf(product), late, note: [when, SHORT_MAKERS[infoOf(product).by], over, moved].filter(Boolean).join(' · ') }, i === active)
      const picture = s?.picture ?? null
      const of = s?.product ?? product
      if (legendOf[i] !== picture) drawLegend(panes.legend(i), picture, of, paletteFor(colors.get(), of), view.simple, unitsNow().speed)
      legendOf[i] = picture
    })
    // Its help in the colors that are on the map and the unit of distances, both of which can have changed.
    showCard(products[active]!)
  }

  /** The pointer is kept as a place on screen, because the map can move beneath it. */
  function showReadout(): void {
    const at = panes.pointer()
    const out = el('readout')
    const point = at && map.unproject([at.x, at.y])
    const place = point && { lat: point.lat, lon: point.lng }
    let line = ''
    const units = unitsNow()
    products.forEach((product, i) => {
      const s = shown[i]
      if (!s || !place || s.product !== product) return panes.read(i, '')
      const sample = 'grid' in s.picture ? null : sampleSweep(s.site, s.picture.sweep, s.beams, place)
      const reading = sample ? sample.reading : sampleGrid((s.picture as { grid: Parameters<typeof sampleGrid>[0] }).grid, place)
      if (reading.kind === 'outside') return panes.read(i, '')
      // The palette on this map may leave values out: weak ones, or ones whose color is see-through. The reading then says so.
      const palette = paletteFor(colors.get(), product)
      const text = view.simple ? describeSimply(product, reading, palette) : describeReading(product, reading, palette, units.speed)
      panes.read(i, text)
      if (i !== active) return
      // Over the ground, as a map of many radars measures it, so that two maps side by side agree.
      const far = distance(sample?.groundKm ?? rangeAzimuth(s.site, place).rangeKm, units.distance, view.simple ? 0 : 1)
      // A picture of the whole scan, or from many radars, has no beam of its own.
      if (view.simple || !sample || infoOf(product).per !== 'tilt') line = `${text}    ${far} from the radar`
      else {
        // Only raw velocity has a limit: wind above it wraps around, as its help says. It is given beside a speed, not beside "No data".
        const limit = sample.limitMs === undefined || reading.kind !== 'value' ? null : describeLimit(sample.limitMs, units.speed)
        line = [text, limit, `${far} at ${sample.azimuthDeg.toFixed(0)}°`, `beam ${beamHeight(sample.heightKm)} MSL`].filter(Boolean).join('    ')
      }
    })
    const under = place && overhead.image && sampleSatellite(overhead.image, place)
    if (under && under.kind !== 'outside') {
      const { band } = overhead.image!
      line = [line, describeSatellite(band, under, paletteOf(colors.get(), `sat-${band}`))].filter(Boolean).join('    ')
    }
    out.textContent = line
  }

  function skyNow(): number {
    return feedTime?.now() ?? Date.now()
  }
  /**
   * Which time the sky has to fit, in whole minutes. Null for now. It is another one for a past
   * scan, and for a radar that has been down, but not for a national map of now over such a radar.
   * The lowest angle is repeated within a scan, so its picture can be minutes after the scan began.
   */
  function skyTime(): number | null {
    const past = isPast()
    const on = [shown[active], ...shown].filter((s) => !!s)
    const own = on.find((s) => ['measured', 'hookline'].includes(infoOf(s.product).by)) ?? (past ? undefined : on[0])
    const time = own ? timeOf(own.picture) : past ? player.here?.startMs : scan?.startMs
    if (time === undefined || (!past && ageLevel(skyNow() - time) !== 'stale')) return null
    return Math.floor(time / 60_000) * 60_000
  }
  /** The satellite picture and lightning that belong to the scan on screen. */
  function drawSky(): void {
    const atMs = skyTime()
    sky.want({ site: site?.id ?? '', band: view.satellite, lightning: view.lightning, atMs })
    const before = overhead
    overhead = sky.look()
    if (overhead.image !== before.image) {
      if (overhead.image) satellite.show(overhead.image)
      else satellite.clear()
      drawCoast(map, overhead.image !== null)
      describe()
      showReadout()
    }
    const now = atMs ?? skyNow()
    // Marks fade, so they are drawn again as time passes.
    const key = `${atMs}|${Math.floor(now / FADE_MS)}|${overhead.flashes.length}|${overhead.flashes.at(-1)?.timeMs}`
    if (key !== flashesOf) {
      flashesOf = key
      drawFlashes(map, overhead.flashes, now)
      radar.addTo(map)
    }
    const text = overhead.problem ?? ''
    if (el('sky-notice').textContent !== text) el('sky-notice').textContent = text
    el('sky-notice').hidden = text === ''
  }

  /** Of the picture on the active map, which can be older than the scan. */
  function showAge(): void {
    drawSky()
    const time = el('scan-time')
    const age = el('scan-age')
    const s = shown[active]
    el('scan-live').hidden = !scan?.live || !s || !showsNewest()
    if (!s || !feedTime) {
      time.textContent = age.textContent = ''
      delete age.dataset['level']
      return
    }
    const at = timeOf(s.picture)
    const old = feedTime.now() - at
    const past = isPast()
    time.textContent = clockTime(at, feedTime.now(), { seconds: true, day: 'date-always', utc: inUtc() })
    age.dataset['level'] = past ? 'past' : ageLevel(old)
    age.textContent = `${past ? 'PAST: ' : ageLevel(old) === 'stale' ? 'STALE: ' : ''}${formatAge(old)}`
  }

  /**
   * Where the map is, as it is kept for a radar. Several maps are smaller and show the same
   * ground from farther away, so the zoom that is kept is that of one map.
   */
  function placeFor(of: Site) {
    const { lng, lat } = map.getCenter().wrap()
    const round = (value: number, digits: number) => Number(value.toFixed(digits))
    return { site: of.id, lon: round(lng, 5), lat: round(lat, 5), zoom: round(map.getZoom() - zoomOut(), 3) }
  }

  /** Keeps where the map is, for the radar that is chosen. */
  function keepPlace(): void {
    if (site && keptRead) kept.set({ map: placeFor(site) })
  }

  /** `move`: the map goes to the radar when it shows too much of the country to see the picture. */
  function choose(next: Site, move = true): void {
    // First of all: the main process only answers for the site that it was told last.
    window.hookline.selectSite(next.id).catch((error) => {
      console.error(error)
      notify('Could not save your site choice', 'alarm')
    })
    if (next.id !== site?.id) {
      site = next
      scan = newestId = motion = relative = null
      stormsKnown = false
      stormTrouble = null
      shown = []
      settled = []
      clearTimeout(patience)
      patience = undefined
      radar.clear()
      products.forEach((_, i) => { panes.say(i, null); mark(i, '') })
      live.want('', 0, [])
      player.reset()
      pastMotions.clear()
      storms.clear()
      warnings.setPlace(next)
      refresh()
      showAge()
      showReadout()
      el('site-id').textContent = next.id
      el('site-name').textContent = next.name
      drawSites(map, sites, next.id)
      if (move && map.getZoom() < SITE_ZOOM - 1 + zoomOut()) map.easeTo({ center: [next.lon, next.lat], zoom: SITE_ZOOM + zoomOut() })
      keepPlace() // The place now belongs to this radar, also when the map stays where it is.
    }
  }

  window.hookline.onStatus((status: RadarStatus) => {
    if (status.site !== site?.id) return
    feedTime = new SteadyTime(status.nowMs)
    if (status.problem) notify(status.problem, 'alarm')
    else notify(status.loading ? 'Loading the newest scan' : '')
    if (!status.scan) scan = null
    else if (status.scan.id !== scan?.id) {
      scan = status.scan
      newestId = scan.id
      choseMs = performance.now()
      player.newScan(scan.id, scan.live ? scan.startMs : null)
      refresh()
    } else scan = status.scan
    showAge()
  })

  // So that Space plays the loop after a click, and does not press the same button or box
  // again. The click may have replaced the button, so this goes by what has the focus now.
  let byMouse = false
  about.addEventListener('close', () => byMouse && (document.activeElement as HTMLElement | null)?.blur()) // It gives the focus back late.
  addEventListener('pointerdown', () => { byMouse = true }, true)
  addEventListener('keydown', (e) => {
    // A menu of the loop that the mouse was used on gives the keyboard back too, or S would pick "Slow" in it and 2 a speed.
    // It is closed by now: no key gets here while it is open. Arrows and the like stay its own.
    const menu = byMouse && (e.key.length === 1 || e.key === 'Escape') ? document.querySelector<HTMLElement>('#loop select:focus') : null
    menu?.blur()
    // Only a key that types, or that the page or what has the focus acts on, means that the keyboard is in use now.
    // Not Shift, Alt, Control and the like: they come before the key that they go with, and with a switch to another program and back.
    if (e.key.length === 1 || /^(Escape|Enter|Tab|Arrow|Home|End|Page)/.test(e.key)) byMouse = false
  }, true)
  addEventListener('click', () => {
    const held = document.activeElement as HTMLElement | null
    if (byMouse && held?.matches('button, input[type="checkbox"]')) held.blur()
  })
  // A click on a menu opens it, so the menu can only let go once something was chosen in it.
  document.querySelector('#loop')!.addEventListener('change', (e) => {
    if (byMouse && (e.target as HTMLElement).matches('select')) (e.target as HTMLElement).blur()
  })
  map.on('move', showReadout)
  map.on('moveend', keepPlace)
  // The PC has its connection back, so what could not be loaded is asked for again now.
  addEventListener('online', () => {
    window.hookline.connectionBack().catch((error) => console.warn(error))
    player.online()
    live.online()
  })
  setInterval(() => {
    showAge()
    describe()
  }, 5000)

  const saved = sites.find((s) => s.id === last)
  if (saved) {
    // Where the map was for this radar the last time, however far out. Else over the radar.
    const place = kept.get().map
    if (place?.site === saved.id) map.jumpTo({ center: [place.lon, place.lat], zoom: place.zoom + zoomOut() })
    else map.jumpTo({ center: [saved.lon, saved.lat], zoom: SITE_ZOOM + zoomOut() })
    choose(saved, false)
  } else drawAll()
  if (!keptRead) {
    // The file is read again until that works, as for the colors. Until then the map is where the start put it, which is not for keeping.
    // Whether the map was moved from there is told by its middle and by a move that a hand made, and not by its zoom:
    // the map's own zoom changes with the number of maps, and the zoom that is kept changes with the shape of the window when there are 2 or 8 maps.
    const middle = () => site && JSON.stringify({ ...placeFor(site), zoom: null })
    const put = middle()
    let byHand = false
    const hand = (e: { originalEvent?: unknown }) => { byHand ||= e.originalEvent !== undefined }
    map.on('move', hand)
    const again = setInterval(() => void window.hookline.loadKept().then(({ map: place }) => {
      clearInterval(again)
      map.off('move', hand)
      keptRead = true
      // Back to where the map was the last time, unless it was moved or another radar chosen meanwhile: that is the newer choice, and is kept.
      if (site && place?.site === site.id && !byHand && middle() === put) map.jumpTo({ center: [place.lon, place.lat], zoom: place.zoom + zoomOut() })
      else keepPlace()
    }, () => {}), READ_AGAIN_MS)
  }
  document.body.dataset['ready'] = 'true'
}

start().catch((error) => {
  console.error(error)
  notify(error instanceof GPUInitializationError
    ? 'This computer cannot draw the map. Hookline needs working graphics (WebGL2). Restart the computer, or update its system software or graphics driver.'
    : 'Could not start Hookline. Close it and open it again.', 'alarm')
})
