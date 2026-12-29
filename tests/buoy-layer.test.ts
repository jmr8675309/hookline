import { expect, it } from 'vitest'
import type { Buoy } from '../src/core/buoys'
import { buoyFeatures, isShown } from '../src/renderer/buoy-layer'

const MIN = 60_000
const NOW = 100 * 60 * MIN
const buoy = (more: Partial<Buoy> = {}): Buoy => ({
  id: '41004', name: 'Test', owner: 'NDBC', type: 'buoy', lat: 32, lon: -79, timeMs: NOW - 10 * MIN,
  wind: { ms: 10, gustMs: null, fromDeg: 300, timeMs: NOW - 10 * MIN }, waves: { m: 1.2, periodS: 5, averageS: 4, fromDeg: 230, timeMs: NOW - 40 * MIN },
  pressureMb: null, trendMb: null, airC: null, waterC: null, dewC: null, visibilityNmi: null, tideFt: null, ...more,
})
const look = { selected: null, units: { speed: 'mph', distance: 'mi' }, nowMs: NOW } as const
const of = (b: Buoy, more = {}) => buoyFeatures([b], { ...look, ...more })[0]!.properties

it('names wind and waves, and points where the wind goes', () => {
  expect(of(buoy())).toMatchObject({ label: '22 mph\n3.9 ft waves', blowsTo: 120, old: false, fixed: false })
  expect(of(buoy(), { units: { speed: 'kt', distance: 'km' } }).label).toBe('19 kt\n1.2 m waves')
  const calm = of(buoy({ wind: { ms: 0, gustMs: null, fromDeg: 0, timeMs: NOW }, waves: null }))
  expect(calm.label).toBe('Calm')
  expect(calm).not.toHaveProperty('blowsTo')
})
it('shows no numbers that are over two hours old, also when nothing newer arrives', () => {
  expect(of(buoy(), { nowMs: NOW + 100 * MIN })).toMatchObject({ label: '22 mph', old: false })
  expect(of(buoy(), { nowMs: NOW + 120 * MIN })).toMatchObject({ label: '', old: true })
})
it('holds back coastal stations until there is room, except the chosen one', () => {
  const pier = buoy({ type: 'fixed' })
  expect([isShown(pier, null, 5), isShown(pier, null, 6), isShown(pier, '41004', 5), isShown(buoy(), null, 2)]).toEqual([false, true, true, true])
})
