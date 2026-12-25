import type { GeoJSONSource, Map as MapView } from 'maplibre-gl'
import type { StormPart, StormView } from '../core/storm-view'
import { hasHail, hasTvs } from '../core/storm-view'
import { underNames } from './alert-layer'

// The name starts with "radar", which marks our own layers. See `map.ts`.
const LAYER = 'radar-storms'
/** Apart from the marks: while a font is loading, the map holds back all that shares a source with text. */
const NAMES = `${LAYER}-names`
export const ROTATION_COLOR = '#ff4fd8'
export const TVS_COLOR = '#ff2f2f'

type Feature = { type: 'Feature'; geometry: { type: 'Point'; coordinates: number[] } | { type: 'LineString'; coordinates: number[][] }; properties: Record<string, unknown> }
const point = (p: { lon: number; lat: number }, properties: Record<string, unknown>): Feature =>
  ({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lon, p.lat] }, properties })

/** Draws storms with their paths ahead, one mark for every 15 minutes. Safe to call at any time. */
export function drawStorms(map: MapView, { storms, rotations }: StormView, shown: ReadonlySet<StormPart>, selected: string | null): void {
  const style = map.getStyle()
  if (!style) return // Being rebuilt. This runs again when that is done.
  const features: Feature[] = rotations.map((r) => point(r, { kind: 'rotation', tvs: r.tvs }))
  for (const s of storms) {
    const hail = shown.has('hail') && hasHail(s)
    const tvs = shown.has('rotation') && hasTvs(s, rotations)
    if (s.forecast.length > 0) {
      features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [s, ...s.forecast].map((p) => [p.lon, p.lat]) }, properties: { kind: 'track' } })
    }
    features.push(...s.forecast.map((f) => point(f, { kind: 'mark' })))
    const label = [s.id, tvs ? 'TVS' : '', hail ? `Hail ${s.details!.hail!.maxInches.toFixed(2)} in` : ''].filter(Boolean).join('\n')
    features.push(point(s, { kind: 'storm', label, notable: tvs || hail, tvs, selected: s.id === selected }))
  }
  const data = (some: Feature[]) => ({ type: 'FeatureCollection', features: some }) as Parameters<GeoJSONSource['setData']>[0]
  const [marks, names] = [data(features), data(features.filter((f) => f.properties['kind'] === 'storm'))]
  const source = map.getSource<GeoJSONSource>(LAYER)
  if (source) {
    source.setData(marks)
    map.getSource<GeoJSONSource>(NAMES)?.setData(names)
    return
  }
  map.addSource(LAYER, { type: 'geojson', data: marks })
  map.addSource(NAMES, { type: 'geojson', data: names })
  const above = underNames(style.layers)
  const only = (kind: string) => ['==', ['get', 'kind'], kind] as ['==', ['get', string], string]
  for (const [id, color, width] of [[`${LAYER}-edge`, '#05080a', 4], [`${LAYER}-track`, '#ffffff', 1.5]] as const) {
    map.addLayer({ id, type: 'line', source: LAYER, filter: only('track'), paint: { 'line-color': color, 'line-width': width, 'line-opacity': 0.85 } }, above)
  }
  map.addLayer({
    id: `${LAYER}-marks`, type: 'circle', source: LAYER, filter: only('mark'),
    paint: { 'circle-radius': 3, 'circle-color': '#ffffff', 'circle-stroke-width': 1.5, 'circle-stroke-color': '#05080a' },
  }, above)
  map.addLayer({
    id: `${LAYER}-rotation`, type: 'circle', source: LAYER, filter: only('rotation'),
    paint: { 'circle-radius': 11, 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-width': 3, 'circle-stroke-color': ['case', ['get', 'tvs'], TVS_COLOR, ROTATION_COLOR] },
  }, above)
  map.addLayer({
    id: `${LAYER}-cells`, type: 'circle', source: LAYER, filter: only('storm'),
    paint: {
      'circle-radius': ['case', ['get', 'selected'], 7, 5], 'circle-color': ['case', ['get', 'tvs'], TVS_COLOR, '#0d1114'],
      'circle-stroke-width': ['case', ['get', 'selected'], 3.5, 2], 'circle-stroke-color': '#ffffff',
    },
  }, above)
  // Hail and tornado signatures always show. Plain names give way when it is crowded.
  for (const notable of [false, true]) {
    map.addLayer({
      id: `${NAMES}${notable ? '-notable' : ''}`, type: 'symbol', source: NAMES,
      filter: ['==', ['get', 'notable'], notable],
      layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Regular'], 'text-size': 12, 'text-anchor': 'right', 'text-justify': 'right', 'text-offset': [-0.8, 0], 'text-allow-overlap': notable },
      paint: { 'text-color': '#ffffff', 'text-halo-color': '#05080a', 'text-halo-width': 1.6 },
    }, notable ? undefined : above)
  }
}
