import { describe, expect, it } from 'vitest'
import { AZIMUTH_BINS, buildAzimuthIndex } from '../src/core/sweep-texture'

const at = (index: Uint16Array, deg: number) => index[Math.floor((deg / 360) * AZIMUTH_BINS)]
const full = (width: 0.5 | 1, start = width / 2) =>
  Float32Array.from({ length: 360 / width }, (_, i) => (start + i * width) % 360)

describe('buildAzimuthIndex', () => {
  it('covers the whole circle when no beam is missing', () => {
    expect(buildAzimuthIndex(full(0.5), 0.5).includes(0)).toBe(false)
    expect(buildAzimuthIndex(full(1), 1).includes(0)).toBe(false)
  })

  it('stores row + 1 for the beam centered nearest each azimuth', () => {
    const index = buildAzimuthIndex(full(1), 1)
    expect(at(index, 90.5)).toBe(91)
    expect(at(index, 90.1)).toBe(91)
    expect(at(index, 89.9)).toBe(90)
  })

  it('handles sweeps that start mid-circle and wrap past north', () => {
    const index = buildAzimuthIndex(full(1, 200.5), 1)
    expect(at(index, 200.5)).toBe(1)
    expect(at(index, 0.5)).toBe(161)
    expect(at(index, 359.5)).toBe(160)
  })

  it('wraps a beam centered on north to both sides', () => {
    const index = buildAzimuthIndex(Float32Array.of(0), 1)
    expect(at(index, 0.3)).toBe(1)
    expect(at(index, 359.7)).toBe(1)
  })

  it('leaves a gap where beams are missing instead of stretching a neighbor', () => {
    const azimuths = full(1).filter((a) => a < 100 || a > 105)
    const index = buildAzimuthIndex(azimuths, 1)
    expect(at(index, 102.5)).toBe(0)
    expect(at(index, 99.5)).toBe(100)
  })

  it('closes hairline gaps from uneven antenna motion', () => {
    const index = buildAzimuthIndex(Float32Array.of(10, 10.6), 0.5)
    expect(at(index, 10.27)).toBe(1)
    expect(at(index, 10.33)).toBe(2)
  })

  it('returns all gaps for an empty sweep', () => {
    expect(buildAzimuthIndex(new Float32Array(), 0.5).every((v) => v === 0)).toBe(true)
  })
})

it('leaves a gap for even one missing beam', () => {
  const beams = full(1).filter((deg) => deg !== 100.5)
  const index = buildAzimuthIndex(beams, 1)
  expect([at(index, 99.5), at(index, 100.5), at(index, 101.5)]).toEqual([100, 0, 101])
})
