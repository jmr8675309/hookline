import type { Map as MapView } from 'maplibre-gl'

// The name starts with "radar", which marks our own layers. See `map.ts`.
const LAYER = 'radar-coast'

/** A satellite picture hides the difference between land and water, so while there is one, shores get a thin line. Safe at any time. */
export function drawCoast(map: MapView, on: boolean): void {
  const style = map.getStyle()
  if (!style) return // Being rebuilt. This runs again when that is done.
  if (map.getLayer(LAYER)) return void map.setLayoutProperty(LAYER, 'visibility', on ? 'visible' : 'none')
  const water = style.layers.find((l) => 'source-layer' in l && l['source-layer'] === 'water')
  if (!on || !water || !('source' in water) || typeof water.source !== 'string' || !map.getLayer('radar')) return
  map.addLayer({
    id: LAYER, type: 'line', source: water.source, 'source-layer': 'water',
    paint: { 'line-color': 'rgba(240,241,242,0.4)', 'line-width': 0.8 },
  }, 'radar')
}
