import { describe, expect, it } from 'vitest'
import { groundRangeKm, slantRangeKm } from '../src/core/geometry'

describe('slantRangeKm', () => {
  it('reverses groundRangeKm', () => {
    for (const elev of [0.5, 4, 19.5]) for (const site of [0, 0.37, 2.2]) for (const slant of [0.25, 100, 230, 460])
      expect(slantRangeKm(groundRangeKm(slant, elev, site), elev, site)).toBeCloseTo(slant, 6)
  })
  it('gives 100 km along the beam for 93.8914 km over the ground at 19.5 degrees', () => {
    expect(slantRangeKm(93.8914, 19.5, 0)).toBeCloseTo(100, 3)
  })
})
