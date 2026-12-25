import { expect, test } from 'vitest'
import type { Map as MapView } from 'maplibre-gl'
import { drawFlashes, flashAge } from '../src/renderer/flash-layer'

const NOW = Date.UTC(2026, 11, 25)
const ago = (minutes: number) => flashAge({ lat: 30, lon: -90, timeMs: NOW - minutes * 60_000 }, NOW)

test('lightning ages from new to gone over 15 minutes', () => {
  expect(ago(0)).toBe(0)
  expect(ago(7.5)).toBe(0.5)
  expect(ago(15)).toBe(1)
  expect(ago(15.1)).toBeNull()
  expect(ago(-1)).toBe(0) // The clocks may differ a little.
})

test('lightning goes beneath the marks and names of storms, and else beneath place names', () => {
  const beneath = (ids: string[]) => {
    let before: string | undefined
    const layers = ids.map((id) => ({ id, type: id.includes('name') ? 'symbol' : 'line' }))
    drawFlashes({ getStyle: () => ({ layers }), getSource: () => undefined, addSource: () => {}, addLayer: (_: unknown, id?: string) => { before = id } } as unknown as MapView, [], NOW)
    return before
  }
  expect(beneath(['road', 'radar-alerts', 'radar-storms-edge', 'radar-storms-names', 'place-name'])).toBe('radar-storms-edge')
  expect(beneath(['road', 'radar-alerts', 'place-name'])).toBe('place-name')
})
