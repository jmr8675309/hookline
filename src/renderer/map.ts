import { Map as MapView, setWorkerUrl, type StyleSpecification } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { MAP_CANVAS_LIMIT } from '../core/system'
import { HOME_VIEW } from '../shared/view'
import { TileWatch } from './tile-watch'

setWorkerUrl(workerUrl)

const STYLE_URL = 'https://tiles.openfreemap.org/styles/dark'
const LOAD_LIMIT_MS = 8000
const RETRY_MS = 30_000
const FIRST_NOTICE_MS = 3000
const LOOK_MS = 2000
const MAX_WAIT_MS = 300_000
/** Enough to show radar on when the map host cannot be reached. */
const PLAIN: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#0c0c0c' } }],
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(LOAD_LIMIT_MS) })
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`)
  return (await res.json()) as T
}

/** The base map, only once everything it needs to start can be loaded. */
async function loadStyle(): Promise<StyleSpecification> {
  const style = await getJson<StyleSpecification>(STYLE_URL)
  await Promise.all(Object.values(style.sources).map((s) => ('url' in s && s.url ? getJson(s.url) : null)))
  return style
}

/** Keeps places readable when bright radar colors are underneath. */
function restyle(map: MapView): void {
  for (const layer of map.getStyle().layers) {
    const { id, type } = layer
    if (id.startsWith('radar')) continue
    if (type === 'symbol') {
      const major = /^place_(city|state|country)/.test(id)
      map.setPaintProperty(id, 'text-color', major ? '#f2f6f7' : '#c5d0d5')
      map.setPaintProperty(id, 'text-halo-color', 'rgba(10,14,17,0.78)')
      map.setPaintProperty(id, 'text-halo-width', 1.3)
      map.setPaintProperty(id, 'text-halo-blur', 0.3)
    } else if (type === 'line' && /^highway_.*casing$/.test(id)) {
      map.setLayoutProperty(id, 'visibility', 'none')
    } else if (type === 'line' && id.startsWith('highway_')) {
      map.setPaintProperty(id, 'line-color', id.includes('motorway') ? 'rgba(226,234,238,0.5)' : 'rgba(200,212,218,0.26)')
      map.setPaintProperty(id, 'line-width', ['interpolate', ['linear'], ['zoom'], 5, 0.7, 10, 1.4, 15, 4])
    } else if (type === 'line' && id.startsWith('boundary_')) {
      map.setPaintProperty(id, 'line-color', 'rgba(235,240,242,0.55)')
    }
  }
}

/** The connection or the host failed, so the same request may work later. */
const mayWorkLater = (status: number | undefined) => status === undefined || status === 0 || status === 429 || status >= 500

/**
 * Creates the map on a plain background, so that radar never waits for the map
 * host, then puts the base map in and keeps it whole. `install` puts our own
 * layers on the map. It runs whenever the map's layers have been rebuilt: at the
 * start, when the base map arrives, and after the graphics context was lost.
 * `zoomOut` is added to the first zoom, for maps smaller than the window.
 */
export function createMap(container: HTMLElement, zoomOut: number, install: (map: MapView) => void, say: (problem: string | null) => void): MapView {
  const map = new MapView({
    container,
    style: PLAIN,
    ...HOME_VIEW,
    zoom: HOME_VIEW.zoom + zoomOut,
    minZoom: 3,
    maxZoom: 15,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    attributionControl: { compact: false },
    // MapLibre's default, written out because it is a choice. On a screen more than 4096 device pixels wide (a 5K
    // screen, a 24-inch iMac) one map is drawn with fewer pixels than the screen has and stretched, so it is a little
    // soft there. It is kept as a limit on the work for each frame until a frame rate has been measured on Apple
    // graphics at Retina size. About says when it takes hold: "drawn at 1.6 of pixel ratio 2".
    maxCanvasSize: [MAP_CANVAS_LIMIT, MAP_CANVAS_LIMIT],
  })
  map.touchZoomRotate.disableRotation()
  map.keyboard.disableRotation()
  // The credit stays in one place, also when the map lies over another part of the window.
  document.querySelector('#status')!.append(container.querySelector('.maplibregl-ctrl-attrib')!)

  /** The whole base map has to be asked for again. */
  let missing = true
  /** Off during the first moments, when a missing map is only still on its way. */
  let tellMissing = false
  let graphicsLost = false
  /** Some tiles did not arrive. */
  let gaps = false
  /** Reloading redraws everything, so a tile that is broken for good is tried less and less often. */
  let gapWaitMs = RETRY_MS
  let gapsDueMs = 0
  /** Tiles are due, but none has come for a while. */
  let slow = false
  const watch = new TileWatch(performance.now())
  let attempt = 0

  const report = () => {
    say(graphicsLost ? 'The graphics card was reset. Restoring the map.'
      : missing ? (tellMissing ? 'The base map is unavailable. Radar still works. Trying again.' : null)
      : gaps ? 'Parts of the base map did not load. Trying again.'
      : slow ? 'The base map is slow to load. Radar still works.' : null)
  }

  async function repair(now = false): Promise<void> {
    const due = missing || (now && (gaps || slow)) || (gaps && performance.now() >= gapsDueMs)
    if (graphicsLost || !due) return
    const mine = ++attempt
    const next = await loadStyle().catch((error) => void console.warn('Base map:', error))
    if (mine !== attempt || graphicsLost) return
    if (!next) {
      tellMissing = true
      report()
      return
    }
    if (gaps) gapWaitMs = Math.min(gapWaitMs * 2, MAX_WAIT_MS)
    missing = gaps = false
    map.setStyle(next, { diff: false }) // `style.load` does the rest.
  }

  map.on('error', (e) => {
    console.warn('Map:', e.error?.message)
    const { sourceId, tile } = e as { sourceId?: string; tile?: unknown }
    if (!sourceId || !mayWorkLater((e.error as { status?: number } | undefined)?.status)) return
    if (tile) {
      if (!gaps) gapsDueMs = performance.now() + gapWaitMs
      gaps = true
    } else missing = tellMissing = true // The source itself failed, so it will never ask for tiles.
    report()
  })
  map.on('data', (e) => {
    const { dataType, sourceId, tile } = e as { dataType?: string; sourceId?: string; tile?: unknown }
    if (dataType !== 'source' || !tile || sourceId?.startsWith('radar')) return
    watch.arrived(performance.now())
  })
  map.on('webglcontextlost', () => {
    graphicsLost = true
    report()
  })
  map.on('style.load', () => {
    restyle(map)
    install(map)
    graphicsLost = false
    report()
    map.once('render', () => (document.body.dataset['map'] = missing ? 'missing' : 'ready'))
    void repair()
  })

  setInterval(() => {
    if (graphicsLost || missing) return
    const state = watch.look(performance.now(), map.areTilesLoaded() === false, map.isMoving())
    slow = state !== 'fine'
    report()
    if (state === 'reload') void repair(true)
  }, LOOK_MS)
  map.on('idle', () => {
    if (!gaps) gapWaitMs = RETRY_MS
  })
  setInterval(() => void repair(), RETRY_MS)
  addEventListener('online', () => void repair(true))
  setTimeout(() => {
    tellMissing = true
    report()
  }, FIRST_NOTICE_MS)
  return map
}
