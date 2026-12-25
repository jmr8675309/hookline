import type { LatLon } from './geometry'
import type { Reading } from './sample'
import type { SatelliteImage } from './satellite'

const rad = (deg: number): number => (deg * Math.PI) / 180

/**
 * Where the satellite has to look to see a point on the ground, in radians, or null
 * when the point is behind the edge of the earth.
 * Source: GOES-R Product Definition and Users' Guide, 416-R-PUG-GRB-0348 Vol. 4 Rev. 1.2
 * (2018), section 7.1.2.8.2. The shader in renderer/satellite-layer.ts does the same.
 *
 * Not its test for hidden points: that leaves out (H - sx) squared, and so passes points up
 * to 0.2 degrees behind the edge. A point on the ellipsoid is in view when its outward
 * normal leans toward the satellite, which comes down to H (H - sx) > a squared.
 */
export function scanAngles(view: SatelliteImage['view'], { lat, lon }: LatLon): { x: number; y: number } | null {
  // Satellites that sweep the other way need another formula. GOES never does.
  if (view.sweep !== 'x') throw new Error(`Cannot place a picture with sweep ${view.sweep}`)
  const { equatorM: a, poleM: b } = view
  const center = Math.atan((b / a) ** 2 * Math.tan(rad(lat)))
  const r = b / Math.sqrt(1 - (1 - (b / a) ** 2) * Math.cos(center) ** 2)
  const h = view.heightM + a
  const east = rad(lon - view.lonDeg)
  const sx = h - r * Math.cos(center) * Math.cos(east)
  const sy = -r * Math.cos(center) * Math.sin(east)
  const sz = r * Math.sin(center)
  if (h * (h - sx) <= a ** 2) return null
  return { x: Math.asin(-sy / Math.hypot(sx, sy, sz)), y: Math.atan(sz / sx) }
}

/** The place in the picture, counted in cells from the center of the first one. It may lie outside. */
export function cellAt(image: SatelliteImage, point: LatLon): { col: number; row: number } | null {
  const angles = scanAngles(image.view, point)
  return angles && { col: (angles.x - image.x0) / image.dx, row: (angles.y - image.y0) / image.dy }
}

/** What the nearest cell holds. The map blends between cells, so its color can differ a little. */
export function sampleSatellite(image: SatelliteImage, point: LatLon): Reading {
  const cell = cellAt(image, point)
  const [col, row] = [Math.round(cell?.col ?? -1), Math.round(cell?.row ?? -1)]
  if (col < 0 || row < 0 || col >= image.cols || row >= image.rows) return { kind: 'outside' }
  const code = image.raw[row * image.cols + col]!
  return code === 0 ? { kind: 'none' } : { kind: 'value', value: (code - image.offset) / image.scale }
}
