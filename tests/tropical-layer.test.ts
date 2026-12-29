import { expect, it } from 'vitest'
import type { TropicalStorm } from '../src/core/tropical'
import { aheadOf, tropicalFeatures } from '../src/renderer/tropical-layer'

const HOUR = 3_600_000
const storm: TropicalStorm = {
  id: 'al01', name: 'Test', type: 'HU', windKt: 100, pressureMb: 950, lat: 25, lon: -80, move: null, asOfMs: 13 * HOUR, advisory: '2', forecastLate: false,
  forecast: {
    advisory: '1', issuedMs: 0, fullName: '', cone: [[[[-81, 24], [-79, 24], [-79, 27], [-81, 24]]]], track: [[[-80, 24], [-80, 26]]],
    points: [0, 12, 24].map((hours) => ({ hours, timeMs: hours * HOUR, lat: 24 + hours / 12, lon: -80, windKt: 60, strength: 'S' })),
    coast: [{ kind: 'TWR', lines: [[[-81, 25], [-81, 26]]] }, { kind: 'HWR', lines: [[[-80.5, 25], [-80.5, 26]]] }],
  },
}
const look = { selected: 'al01', unit: 'mph', utc: true, nowMs: 13 * HOUR } as const

it('leaves out the places where the storm has been already', () => {
  expect(aheadOf(storm).map((p) => p.hours)).toEqual([24])
})
it('draws the cone, the track, the coast, the points ahead and the storm itself', () => {
  const all = tropicalFeatures([storm], look)
  expect(all.map((f) => f.properties.kind)).toEqual(['cone', 'track', 'coast', 'coast', 'point', 'center'])
  expect(all.at(-1)!.properties).toMatchObject({ letter: 'M', label: 'Hurricane Test\nCategory 3, winds up to 115 mph', selected: true })
  expect(all[4]!.properties['label']).toMatch(/00:00 UTC\n70 mph$/)
  // A warning goes over a less urgent one.
  expect(Number(all[3]!.properties['order'])).toBeGreaterThan(Number(all[2]!.properties['order']))
})
it('still marks a storm that has no forecast', () => {
  expect(tropicalFeatures([{ ...storm, forecast: null }], look).map((f) => f.properties.kind)).toEqual(['center'])
})
