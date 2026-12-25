import { describe, expect, test } from 'vitest'
import { cellAt, sampleSatellite, scanAngles } from '../src/core/fixed-grid'
import type { SatelliteImage } from '../src/core/satellite'

const EAST: SatelliteImage['view'] = { lonDeg: -75, heightM: 35786023, equatorM: 6378137, poleM: 6356752.31414, sweep: 'x' }
const WEST = { ...EAST, lonDeg: -137 }

describe('scan angles', () => {
  test('match the worked example in the GOES-R Product User\'s Guide, Vol. 4 Rev. 1.2, 7.1.2.8.2', () => {
    const { x, y } = scanAngles(EAST, { lat: 33.846162, lon: -84.690932 })!
    expect(x).toBeCloseTo(-0.024052, 6)
    expect(y).toBeCloseTo(0.09534, 6)
  })
  test('point straight down beneath the satellite', () => {
    expect(scanAngles(EAST, { lat: 0, lon: -75 })).toEqual({ x: expect.closeTo(0, 12), y: expect.closeTo(0, 12) })
  })
  test('are none behind the edge of the earth, which lies 81.3 degrees away on the equator', () => {
    // At the edge the line of sight only touches: cos(angle) = 6378137 / 42164160.
    expect(scanAngles(EAST, { lat: 0, lon: -75 + 81.2 })).not.toBeNull()
    expect(scanAngles(EAST, { lat: 0, lon: -75 + 81.4 })).toBeNull()
    expect(scanAngles(EAST, { lat: 40, lon: 105 })).toBeNull()
  })
  test('do not care how the longitude is written, on either side of the date line', () => {
    const { x } = scanAngles(WEST, { lat: 20, lon: 175 })!
    expect(x).toBeLessThan(0)
    expect(scanAngles(WEST, { lat: 20, lon: -185 })!.x).toBeCloseTo(x, 12)
    expect(scanAngles(WEST, { lat: 20, lon: 535 })!.x).toBeCloseTo(x, 12)
  })
  test('are refused for satellites that scan the other way around', () => {
    expect(() => scanAngles({ ...EAST, sweep: 'y' }, { lat: 0, lon: -75 })).toThrow(/sweep/)
  })
})

describe('the cell under a point', () => {
  const at = { lat: 33.846162, lon: -84.690932 } // Column 1539 and row 558 of the guide's 2 km picture.
  const image: SatelliteImage = {
    band: 'IR', satellite: 'GOES-19', startMs: 0, view: EAST,
    x0: -0.024052 - 2 * 56e-6, y0: 0.09534 + 56e-6, dx: 56e-6, dy: -56e-6, cols: 4, rows: 3,
    scale: 10, offset: 1000, raw: Uint16Array.from([0, 0, 0, 0, 0, 0, 420, 0, 0, 0, 0, 0]),
  }
  test('counts from the center of the first pixel', () => {
    const cell = cellAt(image, at)!
    expect(cell.col).toBeCloseTo(2, 1)
    expect(cell.row).toBeCloseTo(1, 1)
  })
  test('gives its value, nothing where the picture has a hole, and outside beyond its edges', () => {
    expect(sampleSatellite(image, at)).toEqual({ kind: 'value', value: -58 })
    expect(sampleSatellite(image, { lat: at.lat, lon: at.lon - 0.023 })).toEqual({ kind: 'none' })
    expect(sampleSatellite(image, { lat: at.lat, lon: at.lon + 0.1 })).toEqual({ kind: 'outside' })
    expect(sampleSatellite(image, { lat: at.lat, lon: 100 })).toEqual({ kind: 'outside' })
  })
})
