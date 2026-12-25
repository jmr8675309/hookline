import type { GeoJSONSource, Map as MapView } from 'maplibre-gl'
import { FLASH_MINUTES, type Flash } from '../core/satellite'
import { underNames } from './alert-layer'

// The name starts with "radar", which marks our own layers. See `map.ts`.
const LAYER = 'radar-flashes'

/** 0 for a flash that just happened, 1 for one that is about to go. Null when it is too old. */
export function flashAge(flash: Flash, nowMs: number): number | null {
  const age = (nowMs - flash.timeMs) / (FLASH_MINUTES * 60_000)
  return age > 1 ? null : Math.max(0, age)
}

/** Draws lightning over the radar, under storm marks and place names, fainter with age. Call it again as time passes. Safe at any time. */
export function drawFlashes(map: MapView, flashes: readonly Flash[], nowMs: number): void {
  const style = map.getStyle()
  if (!style) return // Being rebuilt. This runs again when that is done.
  const data = {
    type: 'FeatureCollection' as const,
    features: flashes.flatMap((flash) => {
      const age = flashAge(flash, nowMs)
      return age === null ? [] : [{ type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [flash.lon, flash.lat] }, properties: { age } }]
    }),
  }
  const source = map.getSource<GeoJSONSource>(LAYER)
  if (source) return void source.setData(data)
  map.addSource(LAYER, { type: 'geojson', data })
  const fade = ['interpolate', ['linear'], ['get', 'age'], 0, 1, 1, 0.2] as unknown as number
  map.addLayer({
    id: LAYER, type: 'circle', source: LAYER,
    layout: { 'circle-sort-key': ['-', 0, ['get', 'age']] }, // The newest on top.
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 1.5, 9, 4], 'circle-color': '#fff200', 'circle-opacity': fade,
      'circle-stroke-width': 1.5, 'circle-stroke-color': '#05080a', 'circle-stroke-opacity': fade,
    },
  }, style.layers.find((l) => l.id.startsWith('radar-storms'))?.id ?? underNames(style.layers))
}
