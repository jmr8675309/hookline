import { describe, expect, it } from 'vitest'
import { beamHeightKm, destination, groundRangeKm, rangeAzimuth } from '../src/core/geometry'

const KTLX = { lat: 35.33305, lon: -97.27775 }
const near = (actual: number, expected: number, tolerance: number) =>
  expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(tolerance)

describe('beamHeightKm', () => {
  it('matches the 4/3 earth model', () => {
    near(beamHeightKm(100, 0.5, 0), 1.4611, 0.001)
    near(beamHeightKm(100, 19.5, 0), 33.9016, 0.001)
  })
  it('is above sea level: it starts at the site height', () => {
    near(beamHeightKm(0, 0.5, 0.37), 0.37, 1e-9)
    near(beamHeightKm(100, 0.5, 0.37), 1.4611 + 0.37, 0.001)
  })
})

describe('groundRangeKm', () => {
  it('matches the 4/3 earth model', () => {
    near(groundRangeKm(100, 19.5, 0), 93.8914, 0.001)
  })
  it('is zero at the radar', () => {
    expect(groundRangeKm(0, 0.5, 0.37)).toBe(0)
  })
})

describe('destination', () => {
  it('finds the point 100 km east of KTLX', () => {
    const p = destination(KTLX.lat, KTLX.lon, 90, 100)
    near(p.lat, 35.32805, 0.00001)
    near(p.lon, -96.17542, 0.00001)
  })
  it('keeps longitude within -180 to 180 across the date line', () => {
    const p = destination(13.45, 179.9, 90, 100)
    expect(p.lon).toBeLessThan(-179)
    expect(p.lon).toBeGreaterThanOrEqual(-180)
  })
})

describe('rangeAzimuth', () => {
  it('reverses destination in every direction, near and far', () => {
    const sites = [KTLX, { lat: 64.51, lon: -165.29 }, { lat: 13.45, lon: 179.9 }]
    for (const site of sites) {
      for (const km of [0.25, 2, 100, 460]) {
        for (let az = 0; az < 360; az += 22.5) {
          const back = rangeAzimuth(site, destination(site.lat, site.lon, az, km))
          near(back.rangeKm, km, 0.001)
          const turn = Math.abs(back.azimuthDeg - az)
          near(Math.min(turn, 360 - turn), 0, 0.00001)
        }
      }
    }
  })
  it('gives azimuth from 0 up to but not including 360', () => {
    near(rangeAzimuth(KTLX, { lat: 35.33305, lon: -98 }).azimuthDeg, 270, 0.5)
    const tinyWest = rangeAzimuth({ lat: 0, lon: 0 }, { lat: 1, lon: -1e-18 }).azimuthDeg
    expect(tinyWest).toBeGreaterThanOrEqual(0)
    expect(tinyWest).toBeLessThan(360)
  })
  it('is zero range at the site itself', () => {
    expect(rangeAzimuth(KTLX, KTLX)).toEqual({ rangeKm: 0, azimuthDeg: 0 })
  })
})
