import { expect, it } from 'vitest'
import { isDark, sunElevationDeg } from '../src/core/sun'

// The sun's height along the middle of two eclipses, in whole degrees. From NASA's path tables
// (F. Espenak, eclipse.gsfc.nasa.gov/SEpath/SEpath2001/SE2017Aug21Tpath.html and SE2024Apr08Tpath.html).
it.each([
  ['2017-08-21T16:50:00Z', 41.487, -162.85, 7],
  ['2017-08-21T18:24:00Z', 37.22, -88.262, 64],
  ['2017-08-21T20:02:00Z', 11.57, -29.937, 3],
  ['2024-04-08T16:50:00Z', -2.055, -136.995, 25],
  ['2024-04-08T18:18:00Z', 25.485, -103.947, 70],
  ['2024-04-08T19:54:00Z', 48.47, -27.317, 5],
])('matches the eclipse table at %s', (time, lat, lon, elevation) => {
  expect(Math.abs(sunElevationDeg(lat, lon, Date.parse(time)) - elevation)).toBeLessThan(0.7)
})
it('is as far below the horizon on the other side of the earth', () => {
  const now = Date.parse('2026-12-24T19:00:00Z')
  expect(sunElevationDeg(-41, 84, now)).toBeCloseTo(-sunElevationDeg(41, -96, now), 6)
})
it('calls it dark some time after sunset, not at sunset', () => {
  // Omaha on 24 December 2026: sunset is at about 22:57 UTC.
  const dark = (time: string) => isDark(41.32, -96.37, Date.parse(`2026-12-24T${time}Z`))
  expect(['19:00', '22:57', '23:10', '23:20', '06:00'].map(dark)).toEqual([false, false, false, true, true])
})
