import type { GeoJSONSource, Map as MapView } from 'maplibre-gl'
import { isFixed, READING_OLD_MS, waveText, type Buoy } from '../core/buoys'
import { speed, type Units } from '../core/format'
import { underNames } from './alert-layer'

// The name starts with "radar", which marks our own layers. See `map.ts`.
const LAYER = 'radar-buoys'
/** Apart from the marks: while a font is loading, the map holds back all that shares a source with text. */
const NAMES = `${LAYER}-names`
const ARROW = `${LAYER}-arrow`
const EDGE = '#05080a'
/** Blue, so that no buoy passes for the circle of a radar. */
export const BUOY_COLOR = '#4aa8ff'
/** Coastal stations stand close together, so they wait until there is room. */
export const COAST_ZOOM = 6

export interface BuoyLook { selected: string | null; units: Units; nowMs: number }
export interface BuoyFeature { type: 'Feature'; geometry: { type: 'Point'; coordinates: number[] }; properties: { id: string; fixed: boolean; old: boolean; selected: boolean; label: string; blowsTo?: number } }

/** Whether a station has a mark now, so that it can be picked. */
export const isShown = (b: Buoy, selected: string | null, zoom: number): boolean => !isFixed(b) || b.id === selected || zoom >= COAST_ZOOM

export function buoyFeatures(buoys: readonly Buoy[], { selected, units, nowMs }: BuoyLook): BuoyFeature[] {
  const fresh = (timeMs: number) => nowMs - timeMs <= READING_OLD_MS
  return buoys.map((b) => {
    const wind = b.wind && fresh(b.wind.timeMs) ? b.wind : null
    const waves = b.waves && fresh(b.waves.timeMs) ? b.waves : null
    return {
      type: 'Feature', geometry: { type: 'Point', coordinates: [b.lon, b.lat] },
      properties: {
        id: b.id, fixed: isFixed(b), old: !fresh(b.timeMs), selected: b.id === selected,
        label: [wind && (wind.ms === 0 ? 'Calm' : speed(wind.ms, units.speed)), waves && `${waveText(waves.m, units.distance)} waves`].filter((part) => part !== null).join('\n'),
        // A wind is named after where it comes from. The arrow shows where it goes.
        ...(wind && wind.ms > 0 && wind.fromDeg !== null ? { blowsTo: (wind.fromDeg + 180) % 360 } : {}),
      },
    }
  })
}

/** An arrowhead that stands off its middle, so that it turns around the mark. */
function arrow(): ImageData {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64 // Drawn at half that size, to be sharp on a screen with fine pixels.
  const c = canvas.getContext('2d')!
  c.beginPath()
  c.moveTo(32, 2)
  c.lineTo(42, 19)
  c.lineTo(22, 19)
  c.closePath()
  c.lineJoin = 'round'
  c.lineWidth = 4
  c.strokeStyle = EDGE
  c.stroke()
  c.fillStyle = '#ffffff'
  c.fill()
  return c.getImageData(0, 0, 64, 64)
}

/** Draws buoys with an arrow for the wind, and their wind and waves from nearby. Safe to call at any time. */
export function drawBuoys(map: MapView, buoys: readonly Buoy[], look: BuoyLook): void {
  const style = map.getStyle()
  if (!style) return // Being rebuilt. This runs again when that is done.
  const data = { type: 'FeatureCollection', features: buoyFeatures(buoys, look) } as Parameters<GeoJSONSource['setData']>[0]
  const source = map.getSource<GeoJSONSource>(LAYER)
  if (source) {
    source.setData(data)
    map.getSource<GeoJSONSource>(NAMES)?.setData(data)
    return
  }
  if (buoys.length === 0) return // Nothing is added for someone who never switches them on.
  if (!map.hasImage(ARROW)) map.addImage(ARROW, arrow(), { pixelRatio: 2 })
  for (const id of [LAYER, NAMES]) map.addSource(id, { type: 'geojson', data })
  // The marks go over the names of towns, which would cover them on a coast, and under the names of hurricanes
  // and dangerous storms. The numbers go under all names, and give way to them.
  const overTowns = style.layers.find((l) => l.id.startsWith('radar-tropical-names') || l.id === 'radar-storms-names-notable')?.id
  const above = style.layers.find((l) => l.id.startsWith('radar-tropical-cone-under') || l.id.startsWith('radar-alerts'))?.id ?? underNames(style.layers)
  const old = (yes: number, no: number) => ['case', ['get', 'old'], yes, no] as unknown as number
  for (const fixed of [true, false]) {
    const filter = ['any', ['==', ['get', 'fixed'], fixed], ...(fixed ? [] : [['get', 'selected']])] as unknown as ['==', ['get', string], boolean]
    const id = `${LAYER}-${fixed ? 'coast' : 'sea'}`
    const minzoom = fixed ? COAST_ZOOM : 0
    map.addLayer({
      id: `${id}-wind`, type: 'symbol', source: LAYER, filter: ['all', filter, ['has', 'blowsTo']], minzoom: Math.max(minzoom, 5),
      layout: { 'icon-image': ARROW, 'icon-rotate': ['get', 'blowsTo'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true },
    }, overTowns)
    map.addLayer({
      id, type: 'circle', source: LAYER, filter, minzoom,
      paint: {
        'circle-radius': fixed ? 3.5 : ['interpolate', ['linear'], ['zoom'], 3, 3, 7, 5.5], 'circle-color': ['case', ['get', 'fixed'], '#c3ced3', BUOY_COLOR], 'circle-opacity': old(0.35, 1),
        'circle-stroke-width': ['case', ['get', 'selected'], 3, 1.5], 'circle-stroke-color': ['case', ['get', 'selected'], '#ffffff', EDGE], 'circle-stroke-opacity': old(0.6, 1),
      },
    }, overTowns)
  }
  map.addLayer({
    id: NAMES, type: 'symbol', source: NAMES, minzoom: COAST_ZOOM, filter: ['!=', ['get', 'label'], ''],
    layout: {
      'text-field': ['get', 'label'], 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-variable-anchor': ['left', 'right', 'top', 'bottom'], 'text-radial-offset': 1.6, 'text-justify': 'auto', 'text-max-width': 20,
      // The map finds room for the lowest first.
      'symbol-sort-key': ['case', ['get', 'selected'], 0, ['get', 'fixed'], 2, 1],
    },
    paint: { 'text-color': '#ffffff', 'text-halo-color': EDGE, 'text-halo-width': 1.6 },
  }, above)
}
