import type { Map as MapView } from 'maplibre-gl'
import { expect, it } from 'vitest'
import type { Outline } from '../src/core/alerts'
import { drawAlerts } from '../src/renderer/alert-layer'

interface Layer { id: string; filter?: unknown; paint: Record<string, unknown> }
interface Data { features: { properties: Record<string, unknown> }[] }

/** As much of a map as the outlines need. */
function fakeMap() {
  const layers: Layer[] = []
  const beneath: (string | undefined)[] = []
  let data: Data | null = null
  const map = {
    getStyle: () => ({ layers: [{ id: 'road', type: 'line' }, { id: 'place', type: 'symbol' }] }),
    getSource: () => (data ? { setData: (next: Data) => { data = next } } : undefined),
    addSource: (_id: string, source: { data: Data }) => { data = source.data },
    addLayer: (layer: Layer, under?: string) => {
      layers.push(layer)
      beneath.push(under)
    },
  }
  return { map: map as unknown as MapView, layers, beneath, features: () => data!.features.map((f) => f.properties) }
}
const outline = (id: string, more: Partial<Outline> = {}): Outline => ({
  id, event: id, replaces: [], kind: 'flash', title: '', area: '', facts: [], text: '', instruction: '', sender: '', sentMs: 0, endsMs: null,
  rings: [[[0, 0], [1, 0], [1, 1], [0, 0]]], ...more,
})

it('draws a warning that has not started with a dashed line, and the others whole', () => {
  const t = fakeMap()
  drawAlerts(t.map, [outline('now'), outline('later', { waiting: true })], null)
  expect(t.features()).toMatchObject([{ waiting: false }, { waiting: true }])
  const dashed = t.layers.filter((l) => l.paint['line-dasharray'] !== undefined)
  expect(dashed.map((l) => l.id)).toEqual(['radar-alerts-waiting'])
  expect(dashed[0]!.filter).toEqual(['get', 'waiting'])
  expect(t.layers.find((l) => l.id === 'radar-alerts')!.filter).toEqual(['!', ['get', 'waiting']])
  // The dark edge is under both, so that the dashes show over any radar color.
  expect(t.layers.find((l) => l.id === 'radar-alerts-edge')!.filter).toBeUndefined()
})

it('draws every warning in effect over those that have not started', () => {
  const t = fakeMap()
  drawAlerts(t.map, [outline('later', { waiting: true }), outline('now', { kind: 'tornado' })], null)
  // All go under the same layer, so the one added last is uppermost.
  expect(t.beneath).toEqual(['place', 'place', 'place'])
  expect(t.layers.map((l) => l.id)).toEqual(['radar-alerts-edge', 'radar-alerts-waiting', 'radar-alerts'])
})

it('draws a warning that may have ended dimly, edge and all', () => {
  const t = fakeMap()
  drawAlerts(t.map, [outline('sure'), outline('doubt', { faint: true })], null)
  expect(t.features()).toMatchObject([{ faint: false }, { faint: true }])
  const opacity = (id: string) => t.layers.find((l) => l.id === id)!.paint['line-opacity'] as [string, unknown, number, number]
  for (const id of ['radar-alerts', 'radar-alerts-edge', 'radar-alerts-waiting']) {
    const [op, when, dim, whole] = opacity(id)
    expect([op, when]).toEqual(['case', ['get', 'faint']])
    expect(dim).toBeLessThan(whole * 0.5)
    expect(dim).toBeGreaterThan(0.15) // Still there to be seen.
  }
})

it('changes the line of a warning in place when it starts', () => {
  const t = fakeMap()
  drawAlerts(t.map, [outline('later', { waiting: true })], null)
  drawAlerts(t.map, [outline('later')], null)
  expect(t.features()).toMatchObject([{ waiting: false }])
  expect(t.layers).toHaveLength(3)
})
