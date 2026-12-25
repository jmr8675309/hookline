export interface LatLon {
  lat: number
  lon: number
}

const EARTH_RADIUS_KM = 6371
/**
 * Standard refraction bends the beam as if the earth were 4/3 its size.
 * Source for the beam's path: Doviak and Zrnic, Doppler Radar and Weather Observations, 2nd ed. (1993), eq. 2.28.
 */
const BEAM_RADIUS_KM = (EARTH_RADIUS_KM * 4) / 3

const rad = (deg: number): number => (deg * Math.PI) / 180
const deg = (radians: number): number => (radians * 180) / Math.PI

/** Beam center height above sea level. `siteKm` is the antenna height above sea level. */
export function beamHeightKm(slantKm: number, elevDeg: number, siteKm: number): number {
  const start = BEAM_RADIUS_KM + siteKm
  return Math.sqrt(slantKm ** 2 + start ** 2 + 2 * slantKm * start * Math.sin(rad(elevDeg))) - BEAM_RADIUS_KM
}

/** Distance along the earth's surface to the point under the beam. */
export function groundRangeKm(slantKm: number, elevDeg: number, siteKm: number): number {
  const height = beamHeightKm(slantKm, elevDeg, siteKm)
  return BEAM_RADIUS_KM * Math.asin((slantKm * Math.cos(rad(elevDeg))) / (BEAM_RADIUS_KM + height))
}

/**
 * Distance along the beam to where it passes over a point `groundKm` away.
 * The law of sines in the same triangle (earth's center, antenna, target) as above.
 */
export function slantRangeKm(groundKm: number, elevDeg: number, siteKm: number): number {
  const arc = groundKm / BEAM_RADIUS_KM
  return ((BEAM_RADIUS_KM + siteKm) * Math.sin(arc)) / Math.cos(rad(elevDeg) + arc)
}

/**
 * Point reached from lat, lon after `km` over the ground. Azimuth is clockwise from north.
 * Source: Snyder, Map Projections: A Working Manual, USGS Professional Paper 1395 (1987), chapter 5.
 */
export function destination(lat: number, lon: number, azDeg: number, km: number): LatLon {
  const lat1 = rad(lat)
  const az = rad(azDeg)
  const arc = km / EARTH_RADIUS_KM
  const sinLat2 = Math.sin(lat1) * Math.cos(arc) + Math.cos(lat1) * Math.sin(arc) * Math.cos(az)
  const dLon = Math.atan2(
    Math.sin(az) * Math.sin(arc) * Math.cos(lat1),
    Math.cos(arc) - Math.sin(lat1) * sinLat2
  )
  const lon2 = lon + deg(dLon)
  return { lat: deg(Math.asin(sinLat2)), lon: lon2 - 360 * Math.floor((lon2 + 180) / 360) }
}

/**
 * Ground range and azimuth (0 to under 360, clockwise from north) from site to point.
 * Source: Snyder (1987), chapter 5, with the haversine form for the distance.
 */
export function rangeAzimuth(site: LatLon, point: LatLon): { rangeKm: number; azimuthDeg: number } {
  const lat1 = rad(site.lat)
  const lat2 = rad(point.lat)
  const dLon = rad(point.lon - site.lon)
  const h =
    Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2
  const bearing = deg(
    Math.atan2(
      Math.sin(dLon) * Math.cos(lat2),
      Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon)
    )
  )
  return {
    rangeKm: 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h))),
    // The second remainder turns a rounded-up 360 back into 0.
    azimuthDeg: ((bearing % 360) + 360) % 360
  }
}
