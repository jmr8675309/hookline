import { describe, expect, it } from 'vitest'
import { countParts, describeHail, describeMovement, visibleStorms, type StormPart, hailSize } from '../src/core/storm-view'
import type { Rotation, Storm, StormStatus } from '../src/shared/api'

const storm = (id: string, maxDbz: number, more: Partial<Storm> = {}, details: Partial<NonNullable<Storm['details']>> = {}): Storm => ({
  id, lat: 35, lon: -97, movement: { fromDeg: 225, knots: 40 }, forecast: [],
  details: { tvs: false, hail: { chance: 0, severeChance: 0, maxInches: 0, under: false }, vil: 5, maxDbz, topKft: 30, ...details }, ...more,
})
const spin = (id: string, rank: number, tvs = false): Rotation => ({ lat: 35, lon: -97, rank, number: 1, lowLevel: false, storm: id, lowKnots: 30, maxKnots: 40, baseKft: 5, tvs })
const status = (storms: Storm[], rotations: Rotation[] = []): StormStatus => ({ site: 'KTLX', timeMs: 1, nowMs: 2, loading: false, detailed: true, storms, rotations, problem: null })
const on = (...parts: StormPart[]) => new Set(parts)
const hail = { chance: 80, severeChance: 30, maxInches: 1.25, under: false }

describe('storm view', () => {
  it('hides weak storms unless asked, but never one with hail, rotation or a tornado signature', () => {
    const s = status([storm('A1', 40), storm('B2', 50), storm('C3', 40, {}, { hail }), storm('D4', 40, {}, { tvs: true }), storm('E5', 40), storm('F6', 0, { details: null })], [spin('E5', 6)])
    expect(visibleStorms(s, on('tracks')).storms.map((x) => x.id)).toEqual(['D4', 'E5', 'C3', 'B2'])
    expect(visibleStorms(s, on('weak')).storms.map((x) => x.id)).toEqual(['A1', 'F6'])
    expect(visibleStorms({ ...s, detailed: false }, on('tracks')).storms.map((x) => x.id)).toContain('F6')
    expect(countParts(s)).toEqual({ tracks: 4, weak: 2, hail: 1, rotation: 2, weakRotation: 0 })
  })
  it('splits rotation by strength, and always counts a tornado signature as strong', () => {
    const s = status([], [spin('A1', 4), spin('B2', 5), spin('C3', 2, true)])
    expect(visibleStorms(s, on('rotation')).rotations.map((r) => r.storm)).toEqual(['B2', 'C3'])
    expect(visibleStorms(s, on('weakRotation')).rotations.map((r) => r.storm)).toEqual(['A1'])
  })
  it('always lists a tornado signature while rotation is on, with or without tracks or a storm', () => {
    const alone: Storm = { id: 'Rotation 1', alone: true, lat: 35, lon: -97, movement: null, forecast: [], details: null }
    const s = status([storm('A1', 60), storm('B2', 40, {}, { tvs: true }), alone], [spin('Rotation 1', 3, true)])
    expect(visibleStorms(s, on('rotation')).storms.map((x) => x.id).sort()).toEqual(['B2', 'Rotation 1'])
    expect(visibleStorms(s, on('tracks', 'weak')).storms.map((x) => x.id)).toEqual(['B2', 'A1'])
    expect(countParts(s)).toEqual({ tracks: 2, weak: 0, hail: 0, rotation: 2, weakRotation: 0 })
  })
  it('turns where a storm comes from into where it goes', () => {
    expect(describeMovement(storm('A1', 50))).toBe('Moving northeast at 46 mph')
    expect(describeMovement(storm('A1', 50, { movement: { fromDeg: 170, knots: 10 } }))).toBe('Moving north at 12 mph')
    expect(describeMovement(storm('A1', 50, { movement: { fromDeg: 183, knots: 0 } }))).toBe('Not moving')
    expect(describeMovement(storm('A1', 50, { movement: null }))).toBe('Movement not known yet')
  })
  it('tells no hail apart from no data', () => {
    expect(describeHail(storm('A1', 50, {}, { hail }), false)).toBe('Hail: 80% chance, up to 1.25 in. Severe hail: 30%')
    // The radar often gives the size only as "<0.50". That is a limit, not a size.
    const small = { chance: 60, severeChance: 0, maxInches: 0.5, under: true }
    expect(describeHail(storm('A1', 50, {}, { hail: small }), false)).toBe('Hail: 60% chance, under 0.50 in. Severe hail: 0%')
    expect(hailSize(small)).toBe('under 0.50 in')
    expect(hailSize(hail)).toBe('1.25 in')
    expect(describeHail(storm('A1', 50), false)).toBe('Hail: not expected')
    expect(describeHail(storm('A1', 50, {}, { hail: null }), false)).toBe('Hail: storm is too far away to tell')
    expect(describeHail(storm('A1', 50, { details: null }), false)).toBe('Hail: no data for this scan')
  })
})
