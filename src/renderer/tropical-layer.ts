import type { GeoJSONSource, Map as MapView } from 'maplibre-gl'
import { COAST_KINDS, strengthAt, strengthOf, strengthText, titleOf, windText, type TropicalStorm } from '../core/tropical'
import { clockTime, type SpeedUnit } from '../core/format'
import { underNames } from './alert-layer'

// The name starts with "radar", which marks our own layers. See `map.ts`.
const LAYER = 'radar-tropical'
/** Apart from the marks: while a font is loading, the map holds back all that shares a source with text. */
const NAMES = `${LAYER}-names`
const EDGE = '#05080a'

export interface TropicalLook {
  selected: string | null
  unit: SpeedUnit
  utc: boolean
  nowMs: number
}
type Geometry = { type: 'Point'; coordinates: number[] } | { type: 'MultiLineString'; coordinates: number[][][] } | { type: 'MultiPolygon'; coordinates: number[][][][] }
export interface TropicalFeature { type: 'Feature'; geometry: Geometry; properties: { kind: 'cone' | 'track' | 'coast' | 'point' | 'center'; [more: string]: unknown } }

/** The place each storm has now, and the places it is forecast to reach. The first point of a forecast is where the storm was then. */
export const aheadOf = ({ forecast, asOfMs }: TropicalStorm) => (forecast?.points ?? []).filter((p) => p.hours > 0 && p.timeMs > asOfMs)

export function tropicalFeatures(storms: readonly TropicalStorm[], { selected, unit, utc, nowMs }: TropicalLook): TropicalFeature[] {
  const feature = (geometry: Geometry, properties: TropicalFeature['properties']): TropicalFeature => ({ type: 'Feature', geometry, properties })
  return storms.flatMap((s) => {
    const chosen = s.id === selected
    const all: TropicalFeature[] = []
    if (s.forecast) {
      all.push(feature({ type: 'MultiPolygon', coordinates: s.forecast.cone }, { kind: 'cone', selected: chosen }))
      all.push(feature({ type: 'MultiLineString', coordinates: s.forecast.track }, { kind: 'track' }))
      for (const { kind, lines } of s.forecast.coast) {
        all.push(feature({ type: 'MultiLineString', coordinates: lines }, { kind: 'coast', color: COAST_KINDS.find((k) => k.kind === kind)!.color, order: -COAST_KINDS.findIndex((k) => k.kind === kind) }))
      }
      for (const p of aheadOf(s)) {
        all.push(feature({ type: 'Point', coordinates: [p.lon, p.lat] }, {
          kind: 'point', color: strengthOf(p.strength).color, letter: p.strength,
          label: `${clockTime(p.timeMs, nowMs, { day: Math.abs(p.timeMs - nowMs) > 6 * 86_400_000 ? 'date' : 'weekday', utc })}\n${windText(p.windKt, unit)}`,
        }))
      }
    }
    const strength = strengthAt(s.windKt)
    all.push(feature({ type: 'Point', coordinates: [s.lon, s.lat] }, { kind: 'center', color: strengthOf(strength).color, letter: strength, selected: chosen, label: `${titleOf(s)}\n${strengthText(s, unit)}` }))
    return all
  })
}

/**
 * Draws hurricanes: the cone beneath the radar, so that it changes no radar color, and its edge, the
 * track, the forecast points and the coastal watches above it. Safe to call at any time.
 */
export function drawTropical(map: MapView, storms: readonly TropicalStorm[], look: TropicalLook): void {
  const style = map.getStyle()
  if (!style) return // Being rebuilt. This runs again when that is done.
  const features = tropicalFeatures(storms, look)
  const data = (some: TropicalFeature[]) => ({ type: 'FeatureCollection', features: some }) as Parameters<GeoJSONSource['setData']>[0]
  const [shapes, names] = [data(features), data(features.filter((f) => 'label' in f.properties))]
  const source = map.getSource<GeoJSONSource>(LAYER)
  if (source) {
    source.setData(shapes)
    map.getSource<GeoJSONSource>(NAMES)?.setData(names)
    return
  }
  map.addSource(LAYER, { type: 'geojson', data: shapes })
  map.addSource(NAMES, { type: 'geojson', data: names })
  // Under the outlines of warnings and the marks of storms: those are about the next minutes, and this about days.
  const above = style.layers.find((l) => l.id.startsWith('radar-alerts'))?.id ?? underNames(style.layers)
  const only = (kind: string) => ['==', ['get', 'kind'], kind] as ['==', ['get', string], string]
  const get = (name: string) => ['get', name] as unknown as string
  const ifChosen = (yes: number, no: number) => ['case', ['get', 'selected'], yes, no] as unknown as number
  map.addLayer({ id: `${LAYER}-cone`, type: 'fill', source: LAYER, filter: only('cone'), paint: { 'fill-color': '#ffffff', 'fill-opacity': ifChosen(0.16, 0.1), 'fill-antialias': false } }, map.getLayer('radar') ? 'radar' : above)
  const line = (id: string, kind: string, color: string, width: number, more: object = {}, layout: object = {}) =>
    map.addLayer({ id: `${LAYER}-${id}`, type: 'line', source: LAYER, filter: only(kind), layout: { 'line-join': 'round', 'line-cap': 'round', ...layout }, paint: { 'line-color': color, 'line-width': width, ...more } }, above)
  line('cone-under', 'cone', EDGE, 4, { 'line-opacity': 0.6 })
  line('cone-edge', 'cone', '#ffffff', ifChosen(2.2, 1.5), { 'line-opacity': 0.9 })
  line('coast-under', 'coast', EDGE, 8, { 'line-opacity': 0.8 })
  line('coast', 'coast', get('color'), 5, {}, { 'line-sort-key': ['get', 'order'] })
  line('track-under', 'track', EDGE, 4, { 'line-opacity': 0.7 })
  line('track', 'track', '#ffffff', 1.6, { 'line-dasharray': [2, 2] }, { 'line-cap': 'butt' })
  for (const [kind, radius, ring] of [['point', 8, 1.5], ['center', 11, 3]] as const) {
    map.addLayer({
      id: `${LAYER}-${kind}`, type: 'circle', source: LAYER, filter: only(kind),
      paint: { 'circle-radius': radius, 'circle-color': get('color'), 'circle-stroke-width': ring, 'circle-stroke-color': kind === 'center' ? '#ffffff' : EDGE },
    }, above)
  }
  // Over the place names, and the map finds room for the uppermost first: the name of a storm always
  // shows, the letters come next, and a time goes wherever it covers none of them, or gives way.
  const text = { 'text-color': '#ffffff', 'text-halo-color': EDGE, 'text-halo-width': 1.6 }
  map.addLayer({
    id: `${NAMES}-point`, type: 'symbol', source: NAMES, filter: only('point'), minzoom: 4,
    layout: { 'text-field': get('label'), 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-variable-anchor': ['top', 'bottom', 'left', 'right'], 'text-radial-offset': 1.5, 'text-justify': 'auto', 'text-max-width': 20 },
    paint: text,
  })
  map.addLayer({
    id: `${NAMES}-letters`, type: 'symbol', source: NAMES,
    layout: { 'text-field': get('letter'), 'text-font': ['Noto Sans Bold'], 'text-size': 11, 'text-allow-overlap': true },
    paint: { 'text-color': EDGE },
  })
  map.addLayer({
    id: `${NAMES}-center`, type: 'symbol', source: NAMES, filter: only('center'),
    layout: { 'text-field': get('label'), 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-anchor': 'left', 'text-justify': 'left', 'text-offset': [1.3, 0], 'text-allow-overlap': true, 'text-max-width': 30 },
    paint: text,
  })
}
