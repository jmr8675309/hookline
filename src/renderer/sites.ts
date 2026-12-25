import type { Map as MapView } from 'maplibre-gl'
import { isAirport } from '../core/products/available'
import type { Site } from '../shared/api'

const LAYER = 'radar-sites'
/** Airport radars stand close to the ordinary ones, so their marks wait until there is room. */
const AIRPORT_ZOOM = 8

/** Whether a site has a mark now, so that it can be picked. */
export const isMarked = (s: Site, selected: string | null, zoom: number): boolean => !isAirport(s.id) || s.id === selected || zoom >= AIRPORT_ZOOM

/** Draws the radar sites. Safe to call again after the map's layers were rebuilt. */
export function drawSites(map: MapView, sites: Site[], selected: string | null): void {
  if (!map.getStyle()) return // Being rebuilt. This runs again when that is done.
  if (!map.getSource(LAYER)) addLayers(map, sites)
  const isChosen = ['==', ['get', 'id'], selected ?? ''] as ['==', ['get', string], string]
  for (const id of [LAYER, `${LAYER}-airport`]) map.setPaintProperty(id, 'circle-stroke-color', ['case', isChosen, '#ffffff', '#7c8084'])
  // The chosen one always has its mark.
  for (const id of [LAYER, `${LAYER}-names`]) map.setFilter(id, ['any', ['!', ['get', 'airport']], isChosen])
}

function addLayers(map: MapView, sites: Site[]): void {
  const data = {
    type: 'FeatureCollection' as const,
    features: sites.map((s) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [s.lon, s.lat] },
      properties: { id: s.id, airport: isAirport(s.id) },
    })),
  }
  // Names apart from the marks, which would otherwise wait for the font.
  for (const id of [LAYER, `${LAYER}-names`]) map.addSource(id, { type: 'geojson', data })
  map.addLayer({
    id: `${LAYER}-airport`,
    type: 'circle',
    source: LAYER,
    minzoom: AIRPORT_ZOOM,
    filter: ['get', 'airport'],
    paint: { 'circle-radius': 4, 'circle-color': '#0d1114', 'circle-stroke-width': 1.5, 'circle-stroke-color': '#8b9aa3' },
  })
  map.addLayer({
    id: LAYER,
    type: 'circle',
    source: LAYER,
    paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 4, 8, 7],
      'circle-color': '#0d1114',
      'circle-stroke-width': 2,
      'circle-stroke-color': '#8b9aa3',
    },
  })
  map.addLayer({
    id: `${LAYER}-names`,
    type: 'symbol',
    source: `${LAYER}-names`,
    minzoom: 5,
    layout: { 'text-field': ['get', 'id'], 'text-font': ['Noto Sans Regular'], 'text-size': 11, 'text-offset': [0, 1.3] },
    paint: { 'text-color': '#c3ced3', 'text-halo-color': 'rgba(13,17,20,0.85)', 'text-halo-width': 1.2 },
  })
  map.addLayer({
    id: `${LAYER}-airport-names`,
    type: 'symbol',
    source: `${LAYER}-names`,
    minzoom: AIRPORT_ZOOM,
    filter: ['get', 'airport'],
    layout: { 'text-field': ['get', 'id'], 'text-font': ['Noto Sans Regular'], 'text-size': 10, 'text-offset': [0, 1.1] },
    paint: { 'text-color': '#8b9aa3', 'text-halo-color': 'rgba(13,17,20,0.85)', 'text-halo-width': 1.2 },
  })
}

/** How close to a site's center a click has to be, in pixels. */
const CLICK_REACH = 12

export interface Pick {
  site(site: Site): void
  /** Somewhere else. `point` is the place on screen. */
  place(lon: number, lat: number, point: { x: number; y: number }): void
  holds(lon: number, lat: number, point: { x: number; y: number }): boolean
}

/** The nearest of these places within reach of a point on screen. */
export function nearest<T extends { lon: number; lat: number }>(map: MapView, places: T[], point: { x: number; y: number }): T | null {
  const { lng } = map.getCenter()
  let best: T | null = null
  let reach = CLICK_REACH
  for (const place of places) {
    // The map repeats past the date line. Use the copy nearest the middle of the view.
    const p = map.project([place.lon + 360 * Math.round((lng - place.lon) / 360), place.lat])
    const off = Math.hypot(p.x - point.x, p.y - point.y)
    if (off <= reach) [best, reach] = [place, off]
  }
  return best
}

/** Finds sites by their position, because the drawn ones are not there while layers are rebuilt. */
export function onMapPicked(map: MapView, marked: () => Site[], pick: Pick): void {
  const siteAt = (point: { x: number; y: number }) => nearest(map, marked(), point)
  map.on('click', (e) => {
    const site = siteAt(e.point)
    const { lng, lat } = e.lngLat.wrap()
    if (site) pick.site(site)
    else pick.place(lng, lat, e.point)
  })
  map.on('mousemove', (e) => {
    const { lng, lat } = e.lngLat.wrap()
    map.getCanvas().style.cursor = siteAt(e.point) || pick.holds(lng, lat, e.point) ? 'pointer' : ''
  })
}
