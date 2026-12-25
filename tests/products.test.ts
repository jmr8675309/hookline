import { describe, expect, it } from 'vitest'
import { isAirport, isAvailable, whyNot } from '../src/core/products/available'
import { CATALOG } from '../src/core/products/catalog'
import { averageMotion, describeMotion } from '../src/core/products/motion'
import { sampleGrid } from '../src/core/sample'
import { buildTilts, findTilt } from '../src/core/tilts'
import type { Grid, Moment, MomentSweep } from '../src/core/types'

// Exact by definition: NIST Special Publication 811 (2008), appendix B.8. 1 nautical mile = 1852 m, and a knot is one of them per hour.
const M_PER_NAUTICAL_MILE = 1852

const sweep = (moment: Moment, startMs: number, gateCount: number, gateKm: number, elevationDeg = 0.5): MomentSweep => ({
  moment, startMs, gateCount, gateKm, elevationDeg, plannedDeg: elevationDeg, firstGateKm: 0, azWidthDeg: 1, azimuthsDeg: new Float32Array(360), scale: 2, offset: 66, raw: new Uint16Array(0),
})

describe('isAvailable', () => {
  const all = { elevationDeg: 0.5, moments: ['REF', 'VEL', 'SW', 'ZDR', 'RHO', 'PHI'] as Moment[] }
  it('offers everything at a low tilt of an ordinary radar, and only what exists elsewhere', () => {
    const offered = (site: string, tilt: typeof all) => CATALOG.filter((p) => isAvailable(p.id, site, tilt)).map((p) => p.id)
    expect(offered('KTLX', all)).toHaveLength(CATALOG.length)
    expect(offered('KTLX', { ...all, elevationDeg: 6 })).not.toContain('KDP')
    expect(offered('KTLX', { elevationDeg: 0.5, moments: ['REF', 'RHO'] })).not.toContain('DEBRIS')
    expect(offered('TMCO', { elevationDeg: 0.3, moments: ['REF', 'VEL', 'SW'] }).sort()).toEqual(['CLEAN', 'CREF', 'MESH', 'MESHMAX', 'REF', 'ROTATION', 'SHEAR', 'SRV', 'SW', 'VEL'])
  })
  it('gives the reason when a product cannot be had', () => {
    const high = { elevationDeg: 6, moments: all.moments }
    const noWind = { elevationDeg: 0.9, moments: ['REF', 'RHO'] as Moment[] }
    const airport = { elevationDeg: 0.5, moments: ['REF', 'VEL', 'SW'] as Moment[] }
    expect(whyNot('KDP', 'KTLX', 0, [all, high])).toBeNull()
    expect(whyNot('KDP', 'KTLX', 1, [all, high])).toBe('Low tilts only')
    expect(whyNot('CLEAN', 'KTLX', 1, [all, noWind])).toBe('Not at this tilt')
    expect(whyNot('CLEAN', 'KTLX', 0, [noWind])).toBe('Not in this scan')
    expect(whyNot('ZDR', 'TMCO', 0, [airport])).toBe('Not from airport radars')
    expect(whyNot('CLASS', 'TMCO', 0, [airport])).toBe('Not from airport radars')
  })
  it('knows that San Juan is no airport radar', () => {
    expect(['TMCO', 'TJUA', 'KTLX'].map(isAirport)).toEqual([true, false, false])
  })
})

describe('tilts of airport radars', () => {
  const v = { site: 'TMCO', startMs: 0, finished: true, sweeps: [sweep('REF', 0, 1390, 0.3), sweep('REF', 17, 592, 0.15), sweep('VEL', 17, 592, 0.15), sweep('REF', 78, 592, 0.15), sweep('VEL', 78, 592, 0.15)] }
  it('keeps the far-reaching sweep apart from the fine ones, and the newest fine one on top', () => {
    const tilts = buildTilts(v)
    expect(tilts.map((t) => [t.far, t.byMoment.REF?.gateKm, t.byMoment.REF?.startMs, t.byMoment.VEL?.startMs])).toEqual([[undefined, 0.15, 78, 78], [true, 0.3, 0, undefined]])
    expect(findTilt(tilts, 'REF', 0.5)).toBe(tilts[0])
    expect(findTilt(tilts, 'REF', 0.5, true)).toBe(tilts[1])
    expect(findTilt(tilts, 'VEL', 0.5, true)).toBeNull()
  })
  it('does not split old scans, whose reflectivity had coarser gates than their velocity', () => {
    expect(buildTilts({ ...v, sweeps: [sweep('REF', 0, 460, 1), sweep('VEL', 20, 920, 0.25)] })).toHaveLength(1)
  })
})

it('remembers the first of repeated reflectivity sweeps, but not a short or partial one', () => {
  const [tilt] = buildTilts({ site: 'KTLX', startMs: 0, finished: true, sweeps: [sweep('REF', 5, 1832, 0.25), sweep('REF', 20, 1192, 0.25), sweep('REF', 120, 1832, 0.25)] })
  expect([tilt!.byMoment.REF!.startMs, tilt!.firstRef!.startMs]).toEqual([120, 5])
  expect(buildTilts({ site: 'KTLX', startMs: 0, finished: true, sweeps: [sweep('REF', 5, 1832, 0.25)] })[0]!.firstRef).toBeUndefined()
})

it('averages storm movements as arrows, also across north', () => {
  const near = averageMotion([{ fromDeg: 350, knots: 20 }, null, { fromDeg: 10, knots: 20 }])!
  expect(Math.min(near.fromDeg, 360 - near.fromDeg)).toBeLessThan(0.01)
  expect(near.ms).toBeCloseTo(20 * Math.cos(Math.PI / 18) * (M_PER_NAUTICAL_MILE / 3600), 3)
  expect(averageMotion([null])).toBeNull()
})

it('says where the storms go, in words', () => {
  expect(describeMotion({ fromDeg: 225, ms: 20 })).toBe('northeast at 45 mph')
  expect(describeMotion({ fromDeg: 170, ms: 10 })).toBe('north at 22 mph')
  expect(describeMotion({ fromDeg: 170, ms: 0.1 })).toBe('hardly moving')
})

it('says where the storms come from in degrees, in the unit of the full view', () => {
  // 35 knots, which is 18.006 m/s.
  const motion = { fromDeg: 250, ms: (35 * M_PER_NAUTICAL_MILE) / 3600 }
  expect(describeMotion(motion, 'kt')).toBe('from 250° at 35 kt')
  expect(describeMotion(motion, 'mph')).toBe('from 250° at 40 mph')
  expect(describeMotion(motion, 'm/s')).toBe('from 250° at 18.0 m/s')
  expect(describeMotion({ fromDeg: 249.6, ms: 10 }, 'kt')).toBe('from 250° at 19 kt')
  // North is written 0, never 360, and never a negative angle.
  expect(describeMotion({ fromDeg: 359.7, ms: 10 }, 'kt')).toBe('from 0° at 19 kt')
  for (const unit of ['mph', 'kt', 'm/s'] as const) expect(describeMotion({ fromDeg: 170, ms: 0.1 }, unit)).toBe('hardly moving')
})

it('says "hardly moving" for a movement that would be written as zero', () => {
  const knots = (kt: number) => ({ fromDeg: 250, ms: (kt * M_PER_NAUTICAL_MILE) / 3600 })
  // Knots are written whole, so under half a knot would read "0 kt". Half a mile per hour is 0.43 knots.
  for (const kt of [0, 0.2, 0.43, 0.44, 0.45, 0.49]) expect(describeMotion(knots(kt), 'kt'), `${kt} kt`).toBe('hardly moving')
  expect(describeMotion(knots(0.5), 'kt')).toBe('from 250° at 1 kt')
  // The other units, and the plain words, go by half a mile per hour as they did.
  expect(describeMotion(knots(0.43), 'mph')).toBe('hardly moving')
  expect(describeMotion(knots(0.43), 'm/s')).toBe('hardly moving')
  expect(describeMotion(knots(0.43))).toBe('hardly moving')
  expect(describeMotion(knots(0.44), 'mph')).toBe('from 250° at 1 mph')
  expect(describeMotion(knots(0.44), 'm/s')).toBe('from 250° at 0.2 m/s')
  expect(describeMotion(knots(0.44))).toBe('east at 1 mph')
  // No movement at all is written with a speed of zero, in any unit.
  for (let i = 0; i <= 600; i++) {
    for (const unit of [undefined, 'mph', 'kt', 'm/s'] as const) expect(describeMotion({ fromDeg: 250, ms: i / 1000 }, unit), `${i / 1000} m/s in ${unit}`).not.toMatch(/ at 0(\.0)? /)
  }
})

it('reads the cell of a grid under a point, also across the date line', () => {
  const grid: Grid = { product: 'MESH', timeMs: 0, west: 179.5, north: 20, stepDeg: 0.5, cols: 3, rows: 2, scale: 10, offset: 1, raw: Uint16Array.of(0, 11, 21, 1, 0, 256) }
  expect(sampleGrid(grid, { lat: 19.9, lon: -179.9 })).toEqual({ kind: 'value', value: 1 })
  expect(sampleGrid(grid, { lat: 19.4, lon: -179.4 })).toEqual({ kind: 'value', value: 25.5 })
  expect(sampleGrid(grid, { lat: 19.9, lon: 179.6 })).toEqual({ kind: 'none' })
  expect(sampleGrid(grid, { lat: 19.4, lon: 179.6 })).toEqual({ kind: 'uncovered' })
  for (const p of [{ lat: 20.1, lon: 180 }, { lat: 18.9, lon: 180 }, { lat: 19.5, lon: 179.4 }, { lat: 19.5, lon: -178.9 }]) expect(sampleGrid(grid, p)).toEqual({ kind: 'outside' })
})
