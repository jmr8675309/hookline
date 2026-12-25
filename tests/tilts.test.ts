import { describe, expect, it } from 'vitest'
import { assertUsable, buildTilts, findTilt } from '../src/core/tilts'
import type { Moment, MomentSweep, Volume } from '../src/core/types'

const sweep = (moment: Moment, elevationDeg: number, startMs: number): MomentSweep => ({
  moment, elevationDeg, startMs,
  azimuthsDeg: new Float32Array([0]), azWidthDeg: 0.5,
  gateCount: 1, firstGateKm: 2.125, gateKm: 0.25, scale: 2, offset: 66,
  raw: new Uint16Array([106])
})
const volume = (...sweeps: MomentSweep[]): Volume => ({ site: 'KTLX', startMs: 0, finished: true, sweeps })

describe('buildTilts', () => {
  it('puts reflectivity and velocity from separate 0.5 degree sweeps on one tilt', () => {
    const ref = sweep('REF', 0.48, 1000)
    const vel = sweep('VEL', 0.53, 2000)
    const tilts = buildTilts(volume(ref, vel))
    expect(tilts).toHaveLength(1)
    expect(tilts[0]!.byMoment.REF).toBe(ref)
    expect(tilts[0]!.byMoment.VEL).toBe(vel)
  })

  it('uses the latest of three 0.5 degree sweeps, whatever order they arrive in', () => {
    const a = sweep('REF', 0.5, 1000)
    const b = sweep('REF', 0.48, 2000)
    const c = sweep('REF', 0.52, 3000)
    for (const order of [[a, b, c], [c, b, a], [b, c, a]]) {
      const tilts = buildTilts(volume(...order))
      expect(tilts).toHaveLength(1)
      expect(tilts[0]!.byMoment.REF).toBe(c)
    }
  })

  it('picks the newest sweep separately for each moment', () => {
    const oldRef = sweep('REF', 0.5, 1000)
    const oldVel = sweep('VEL', 0.5, 2000)
    const newRef = sweep('REF', 0.5, 3000)
    const [tilt] = buildTilts(volume(oldRef, oldVel, newRef))
    expect(tilt!.byMoment.REF).toBe(newRef)
    expect(tilt!.byMoment.VEL).toBe(oldVel)
    expect(tilt!.byMoment).not.toHaveProperty('RHO')
  })

  it('returns tilts in ascending elevation order without reordering the volume', () => {
    const v = volume(sweep('REF', 19.5, 3), sweep('REF', 0.5, 1), sweep('REF', 0.9, 2))
    const before = [...v.sweeps]
    expect(buildTilts(v).map((t) => t.elevationDeg)).toEqual([0.5, 0.9, 19.5])
    expect(v.sweeps).toEqual(before)
  })

  it('without planned angles, joins sweeps exactly 0.1 degrees apart but no further', () => {
    expect(buildTilts(volume(sweep('REF', 0.7, 1), sweep('VEL', 0.8, 2)))).toHaveLength(1)
    expect(buildTilts(volume(sweep('REF', 0.7, 1), sweep('VEL', 0.81, 2)))).toHaveLength(2)
  })

  it('does not chain a run of close sweeps into one wide tilt', () => {
    const tilts = buildTilts(volume(sweep('REF', 0.5, 1), sweep('REF', 0.58, 2), sweep('REF', 0.66, 3)))
    expect(tilts.map((t) => t.byMoment.REF!.elevationDeg)).toEqual([0.58, 0.66])
  })

  it('keeps close planned tilts apart, as at KDOX and KCLE', () => {
    const planned = (deg: number, measured: number, at: number) => ({ ...sweep('REF', measured, at), plannedDeg: deg })
    for (const [low, high] of [[0.31, 0.48], [0.4, 0.48]] as const) {
      const a = planned(low, low - 0.04, 1)
      const b = planned(high, high - 0.04, 2)
      const tilts = buildTilts(volume(a, b))
      expect(tilts.map((t) => [t.elevationDeg, t.byMoment.REF])).toEqual([[low, a], [high, b]])
    }
  })

  it('joins repeats of one planned tilt however the measured angles drift', () => {
    const early = { ...sweep('REF', 0.44, 1), plannedDeg: 0.48 }
    const late = { ...sweep('REF', 0.57, 2), plannedDeg: 0.48 }
    const tilts = buildTilts(volume(early, late))
    expect(tilts).toHaveLength(1)
    expect(tilts[0]).toEqual({ elevationDeg: 0.48, byMoment: { REF: late }, firstRef: early })
  })

  it('does not let a cut-off repeat replace a full circle', () => {
    const circle = (beams: number, at: number) => ({ ...sweep('REF', 0.5, at), azimuthsDeg: new Float32Array(beams), gateCount: 1832 })
    const full = circle(720, 1)
    expect(buildTilts(volume(full, circle(12, 2)))[0]!.byMoment.REF).toBe(full)
    expect(buildTilts(volume(full, circle(600, 2)))[0]!.byMoment.REF).toBe(full)
    expect(buildTilts(volume(full, circle(660, 2)))[0]!.byMoment.REF).toBe(full)
    const again = circle(718, 3)
    expect(buildTilts(volume(full, again))[0]!.byMoment.REF).toBe(again)
  })

  it('judges length separately for each moment', () => {
    const ref = { ...sweep('REF', 0.5, 1), gateCount: 1832 }
    const vel = { ...sweep('VEL', 0.5, 2), gateCount: 1192 }
    expect(buildTilts(volume(ref, vel))[0]!.byMoment).toEqual({ REF: ref, VEL: vel })
  })

  it('treats 90% of the longest range as full range', () => {
    const long = { ...sweep('REF', 0.5, 1), gateCount: 1000 }
    const at = (gateCount: number) => ({ ...sweep('REF', 0.5, 2), gateCount })
    expect(buildTilts(volume(long, at(900)))[0]!.byMoment.REF!.gateCount).toBe(900)
    expect(buildTilts(volume(long, at(890)))[0]!.byMoment.REF!.gateCount).toBe(1000)
  })

  it('keeps the full-range sweep when a newer one is much shorter', () => {
    const long = { ...sweep('REF', 0.5, 1000), gateCount: 1832 }
    const short = { ...sweep('REF', 0.5, 2000), gateCount: 1192 }
    const longAgain = { ...sweep('REF', 0.5, 3000), gateCount: 1712 }
    expect(buildTilts(volume(long, short))[0]!.byMoment.REF).toBe(long)
    expect(buildTilts(volume(long, short, longAgain))[0]!.byMoment.REF).toBe(longAgain)
  })

  it('returns no tilts for a volume with no sweeps', () => {
    expect(buildTilts(volume())).toEqual([])
  })
})

describe('assertUsable', () => {
  const check = (beams: number, azWidthDeg: 0.5 | 1, finished = true) => () => {
    const v = { ...volume({ ...sweep('REF', 0.5, 1), azimuthsDeg: new Float32Array(beams), azWidthDeg }, sweep('REF', 4, 2)), finished }
    assertUsable(v, buildTilts(v))
  }
  it('accepts a finished scan whose lowest tilt is a full circle', () => {
    expect(check(720, 0.5)).not.toThrow()
    expect(check(357, 1)).not.toThrow()
  })
  it('refuses a scan the radar stopped partway, even when its lowest tilt is whole', () => {
    expect(check(720, 0.5, false)).toThrow(/stopped/)
  })
  it('refuses a scan whose lowest tilt has a wedge missing, or an empty one', () => {
    expect(check(240, 0.5)).toThrow(/incomplete/)
    expect(check(576, 0.5)).toThrow(/incomplete/)
    expect(check(640, 0.5)).toThrow(/incomplete/)
    expect(check(656, 0.5)).not.toThrow()
    expect(check(180, 1)).toThrow(/incomplete/)
    expect(() => assertUsable(volume(), [])).toThrow(/incomplete/)
  })
})

describe('findTilt', () => {
  const tilts = buildTilts(volume(sweep('REF', 0.5, 1), sweep('VEL', 0.5, 1), sweep('REF', 0.9, 2)))
  it('finds the nearest tilt that has the product, and none that is far off', () => {
    expect(findTilt(tilts, 'REF', 0.8)?.elevationDeg).toBeCloseTo(0.9)
    expect(findTilt(tilts, 'VEL', 0.7)?.elevationDeg).toBeCloseTo(0.5)
    expect(findTilt(tilts, 'VEL', 0.9)).toBeNull()
    expect(findTilt(tilts, 'SW', 0.5)).toBeNull()
  })
})
