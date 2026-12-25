import type { GeoJSONSource, LayerSpecification, Map as MapView } from 'maplibre-gl'
import { ALERT_KINDS, colorOf, rankOf, type Alert, type AlertKind } from '../core/alerts'

// The name starts with "radar", which marks our own layers. See `map.ts`.
const LAYER = 'radar-alerts'

/**
 * The layer to go beneath: over the radar, roads and borders, and under place names.
 * Some labels, such as those of lakes, lie further down, so the first label is not it.
 */
export function underNames(layers: LayerSpecification[]): string | undefined {
  const lastDrawn = layers.findLastIndex((l) => l.type !== 'symbol' && !l.id.startsWith('radar'))
  return layers.slice(lastDrawn + 1).find((l) => !l.id.startsWith('radar') || l.id.startsWith('radar-sites'))?.id
}

/** Draws warning outlines over the radar and under place names, in the colors given. Safe to call at any time. */
export function drawAlerts(map: MapView, alerts: Alert[], selected: string | null, color: (kind: AlertKind) => string = colorOf): void {
  const style = map.getStyle()
  if (!style) return // Being rebuilt. This runs again when that is done.
  const data = {
    type: 'FeatureCollection' as const,
    features: alerts.filter((a) => a.rings.length > 0).map((a) => ({
      type: 'Feature' as const,
      geometry: { type: 'MultiPolygon' as const, coordinates: a.rings.map((ring) => [ring]) },
      properties: { color: color(a.kind), order: ALERT_KINDS.length - rankOf(a.kind), selected: a.id === selected },
    })),
  }
  const source = map.getSource<GeoJSONSource>(LAYER)
  if (source) return void source.setData(data)
  map.addSource(LAYER, { type: 'geojson', data })
  const above = underNames(style.layers)
  const width = (more: number) => ['+', more, ['case', ['get', 'selected'], 2, 0]] as unknown as number
  for (const [id, color, extra] of [[`${LAYER}-edge`, '#05080a', 3], [LAYER, ['get', 'color'] as unknown as string, 0]] as const) {
    map.addLayer({
      id, type: 'line', source: LAYER,
      layout: { 'line-join': 'round', 'line-sort-key': ['get', 'order'] },
      paint: { 'line-color': color, 'line-width': width(2 + extra), 'line-opacity': extra ? 0.75 : 1 },
    }, above)
  }
}
