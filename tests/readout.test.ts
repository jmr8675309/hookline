import { describe, expect, it } from 'vitest'
import { ageLevel, formatAge } from '../src/core/age'
import { destination, groundRangeKm, rangeAzimuth } from '../src/core/geometry'
import { sampleSweep } from '../src/core/sample'
import { buildAzimuthIndex } from '../src/core/sweep-texture'
import type { MomentSweep } from '../src/core/types'

const site = { lat: 35.33305, lon: -97.27775, elevM: 370 }
const raw = new Uint16Array(360 * 500)
raw[90 * 500 + 200] = 106
raw[90 * 500 + 201] = 1
const sweep: MomentSweep = {
  moment: 'REF', elevationDeg: 0.5, startMs: 0, azimuthsDeg: Float32Array.from({ length: 360 }, (_, i) => i + 0.5),
  azWidthDeg: 1, gateCount: 500, firstGateKm: 2.125, gateKm: 0.25, scale: 2, offset: 66, raw,
}
const beams = buildAzimuthIndex(sweep.azimuthsDeg, 1)
const over = (gate: number, az = 90.5) =>
  sampleSweep(site, sweep, beams, destination(site.lat, site.lon, az, groundRangeKm(2.125 + gate * 0.25, 0.5, 0.37)))

describe('sampleSweep', () => {
  it('reads the exact value, range, azimuth and height', () => {
    const s = over(200)
    expect(s.reading).toEqual({ kind: 'value', value: 20 })
    expect(s.rangeKm).toBeCloseTo(52.125, 3)
    expect(s.groundKm).toBeCloseTo(groundRangeKm(52.125, 0.5, 0.37), 3)
    expect(s.azimuthDeg).toBeCloseTo(90.5, 3)
    expect(s.heightKm).toBeCloseTo(0.985, 2)
  })
  it('gives the distance over the ground beside the length along the beam, which at 19.5° is miles longer', () => {
    const steep = { ...sweep, elevationDeg: 19.5 }
    const groundKm = groundRangeKm(2.125 + 200 * 0.25, 19.5, 0.37)
    const point = destination(site.lat, site.lon, 90.5, groundKm)
    const s = sampleSweep(site, steep, beams, point)
    // The same gate, found along the beam.
    expect(s.reading).toEqual({ kind: 'value', value: 20 })
    expect(s.rangeKm).toBeCloseTo(52.125, 3)
    // The ground distance is what a map of many radars shows for this place, and about 3 km less.
    expect(s.groundKm).toBeCloseTo(rangeAzimuth(site, point).rangeKm, 9)
    expect(s.groundKm).toBeCloseTo(groundKm, 3)
    expect(s.rangeKm - s.groundKm).toBeGreaterThan(2.9)
    expect(s.rangeKm - s.groundKm).toBeLessThan(3.2)
  })
  it('gives the limit of the very beam under the point, for a sweep that has limits', () => {
    expect(over(200)).not.toHaveProperty('limitMs')
    // The beam at 90.5° can measure up to 26.4 m/s, all others up to 32.1 m/s.
    const nyquistMs = Float32Array.from({ length: 360 }, (_, i) => (i === 90 ? 26.4 : 32.1))
    const velocity: MomentSweep = { ...sweep, moment: 'VEL', nyquistMs }
    const at = (az: number) => sampleSweep(site, velocity, beams, destination(site.lat, site.lon, az, 50))
    expect(at(90.5).limitMs).toBeCloseTo(26.4, 5)
    expect(at(91.5).limitMs).toBeCloseTo(32.1, 5)
    expect(at(270.5).limitMs).toBeCloseTo(32.1, 5)
    // Empty and folded gates of that beam have the same limit: it belongs to the beam, not to the gate.
    expect(sampleSweep(site, velocity, beams, destination(site.lat, site.lon, 90.5, groundRangeKm(2.125 + 201 * 0.25, 0.5, 0.37)))).toMatchObject({ reading: { kind: 'folded' }, limitMs: expect.closeTo(26.4, 5) })
    // No limit where there is no beam, or where the file gave none.
    const hole = beams.map((b) => (b === 91 ? 0 : b))
    expect(sampleSweep(site, velocity, hole, destination(site.lat, site.lon, 90.5, 50))).not.toHaveProperty('limitMs')
    expect(sampleSweep(site, { ...velocity, nyquistMs: new Float32Array(360) }, beams, destination(site.lat, site.lon, 90.5, 50))).not.toHaveProperty('limitMs')
  })
  it('never reports a number for folded or empty gates', () => {
    expect(over(201).reading).toEqual({ kind: 'folded' })
    expect(over(202).reading).toEqual({ kind: 'none' })
  })
  it('reports nothing beyond the last gate, inside the first, or in a missing beam', () => {
    expect(over(900).reading).toEqual({ kind: 'outside' })
    expect(over(-6).reading).toEqual({ kind: 'outside' })
    const hole = beams.map((b) => (b === 91 ? 0 : b))
    const at = destination(site.lat, site.lon, 90.5, 52)
    expect(sampleSweep(site, sweep, hole, at).reading).toEqual({ kind: 'outside' })
  })
})

describe('scan age', () => {
  const min = 60_000
  it('turns amber after 10 minutes and stale after 20', () => {
    expect([9.9, 10.1, 19.9, 20.1, 600].map((m) => ageLevel(m * min))).toEqual(['fresh', 'aging', 'aging', 'stale', 'stale'])
  })
  it('reads naturally', () => {
    expect([0.2, 4.6, 75, 60 * 26, 60 * 24 * 9.5].map((m) => formatAge(m * min))).toEqual(['under 1 min old', '4 min old', '1 h 15 min old', '26 h old', '9 days old'])
  })
  it('allows a small clock difference', () => {
    expect([ageLevel(-min), formatAge(-min)]).toEqual(['fresh', 'under 1 min old'])
  })
  it('never calls a scan from the future fresh', () => {
    for (const ahead of [3, 60, 20 * 60]) {
      expect(ageLevel(-ahead * min)).toBe('unknown')
      expect(formatAge(-ahead * min)).toBe("age unknown, check this computer's clock")
    }
  })
})
