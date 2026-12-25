const rad = (deg: number): number => (deg * Math.PI) / 180
const DAY_MS = 86_400_000
/** 1 January 2000, 12:00, which is Julian date 2451545. */
const EPOCH_MS = Date.UTC(2000, 0, 1, 12)

/**
 * Height of the sun's center above the horizon in degrees, below 0 when it is down. Good to
 * about 0.02 degrees, without the bending of light by the air (0.6 degrees at the horizon).
 * Sources: U.S. Naval Observatory, "Computing Approximate Solar Coordinates" (aa.usno.navy.mil/faq/sun_approx)
 * for the sun's place in the sky, "Computing Greenwich Apparent Sidereal Time" (aa.usno.navy.mil/faq/GAST), the
 * mean time there, for the turning earth, and "Computing Altitude and Azimuth" (aa.usno.navy.mil/faq/alt_az).
 */
export function sunElevationDeg(lat: number, lon: number, timeMs: number): number {
  const days = (timeMs - EPOCH_MS) / DAY_MS
  const anomaly = rad(357.529 + 0.98560028 * days)
  const along = rad(280.459 + 0.98564736 * days + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly))
  const tilt = rad(23.439 - 0.00000036 * days)
  const ascension = Math.atan2(Math.cos(tilt) * Math.sin(along), Math.cos(along))
  const declination = Math.asin(Math.sin(tilt) * Math.sin(along))

  const midnightMs = Math.floor(timeMs / DAY_MS) * DAY_MS
  const hours = (timeMs - midnightMs) / 3_600_000
  const siderealHours = 6.697375 + (0.065709824279 * (midnightMs - EPOCH_MS)) / DAY_MS + 1.0027379 * hours
  const hourAngle = rad(siderealHours * 15 + lon) - ascension
  const sine = Math.cos(hourAngle) * Math.cos(declination) * Math.cos(rad(lat)) + Math.sin(declination) * Math.sin(rad(lat))
  return (Math.asin(sine) * 180) / Math.PI
}

/**
 * Whether a VISIBLE picture shows nothing but black. In real pictures from December 2026 the ground
 * still gave a reflectance of 0.003 to 0.007 at sunset, 0.001 to 0.002 at 3 degrees below the horizon, and 0 at 5.
 */
export const isDark = (lat: number, lon: number, timeMs: number): boolean => sunElevationDeg(lat, lon, timeMs) < -3
