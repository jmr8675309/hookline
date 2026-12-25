import type { FilterSpecification, GeoJSONSource, LayerSpecification, Map as MapView } from 'maplibre-gl'
import { ALERT_KINDS, colorOf, rankOf, type AlertKind, type Outline } from '../core/alerts'

// The name starts with "radar", which marks our own layers. See `map.ts`.
const LAYER = 'radar-alerts'
/** Dash and gap of an outline that has not started yet, in line widths. */
const WAITING_DASHES = [3, 2.5]
/** How much is left of a line whose warning may have ended. */
const FAINT = 0.35

/**
 * The layer to go beneath: over the radar, roads and borders, and under place names.
 * Some labels, such as those of lakes, lie further down, so the first label is not it.
 */
export function underNames(layers: LayerSpecification[]): string | undefined {
  const lastDrawn = layers.findLastIndex((l) => l.type !== 'symbol' && !l.id.startsWith('radar'))
  return layers.slice(lastDrawn + 1).find((l) => !l.id.startsWith('radar') || l.id.startsWith('radar-sites'))?.id
}

/**
 * Draws warning outlines over the radar and under place names, in the colors given.
 * One that has not started yet gets a dashed line, and one that may have ended a dim one. Safe to call at any time.
 */
export function drawAlerts(map: MapView, alerts: Outline[], selected: string | null, color: (kind: AlertKind) => string = colorOf): void {
  const style = map.getStyle()
  if (!style) return // Being rebuilt. This runs again when that is done.
  const data = {
    type: 'FeatureCollection' as const,
    features: alerts.filter((a) => a.rings.length > 0).map((a) => ({
      type: 'Feature' as const,
      geometry: { type: 'MultiPolygon' as const, coordinates: a.rings.map((ring) => [ring]) },
      properties: { color: color(a.kind), order: ALERT_KINDS.length - rankOf(a.kind), selected: a.id === selected, waiting: a.waiting === true, faint: a.faint === true },
    })),
  }
  const source = map.getSource<GeoJSONSource>(LAYER)
  if (source) return void source.setData(data)
  map.addSource(LAYER, { type: 'geojson', data })
  const above = underNames(style.layers)
  const width = (more: number) => ['+', more, ['case', ['get', 'selected'], 2, 0]] as unknown as number
  const waiting = ['get', 'waiting'] as unknown as boolean
  const opacity = (whole: number) => ['case', ['get', 'faint'], whole * FAINT, whole] as unknown as number
  // The dark edge stays whole under a dashed line, so that the dashes show over any radar color.
  // Lowest first. The most urgent kind is on top within a layer only, so the dashed lines
  // have theirs under the whole ones: what is in effect now is over all that has not started.
  const layers = [
    { id: `${LAYER}-edge`, color: '#05080a', extra: 3 },
    { id: `${LAYER}-waiting`, color: ['get', 'color'] as unknown as string, extra: 0, filter: waiting, dashes: WAITING_DASHES },
    { id: LAYER, color: ['get', 'color'] as unknown as string, extra: 0, filter: ['!', waiting] },
  ]
  for (const { id, color, extra, filter, dashes } of layers) {
    map.addLayer({
      id, type: 'line', source: LAYER, ...(filter === undefined ? {} : { filter: filter as FilterSpecification }),
      layout: { 'line-join': 'round', 'line-sort-key': ['get', 'order'] },
      paint: { 'line-color': color, 'line-width': width(2 + extra), 'line-opacity': opacity(extra ? 0.75 : 1), ...(dashes ? { 'line-dasharray': dashes } : {}) },
    }, above)
  }
}
