import { beamHeightKm, rangeAzimuth, slantRangeKm, type LatLon } from './geometry'
import { AZIMUTH_BINS } from './sweep-texture'
import { BELOW_THRESHOLD, RANGE_FOLDED, UNCOVERED, type Grid, type MomentSweep } from './types'

export type Reading = { kind: 'value'; value: number; atLeast?: true } | { kind: 'folded' | 'none' | 'outside' | 'uncovered' }

export interface Sample {
  reading: Reading
  /** Along the beam, which is longer than the way over the ground: by miles at a steep angle. */
  rangeKm: number
  /** Over the ground, as measured on the map. This is the distance to show. */
  groundKm: number
  azimuthDeg: number
  /** Beam center above sea level. */
  heightKm: number
  /**
   * The fastest wind in m/s that this beam can measure before it wraps around and shows the
   * wrong way (its Nyquist velocity). Only raw velocity has it, and only where the radar's file gives it.
   */
  limitMs?: number
}

/** The gate under a point, found the same way the map finds it. */
export function sampleSweep(site: LatLon & { elevM: number }, sweep: MomentSweep, beams: Uint16Array, point: LatLon): Sample {
  const siteKm = site.elevM / 1000
  const { rangeKm: groundKm, azimuthDeg } = rangeAzimuth(site, point)
  const rangeKm = slantRangeKm(groundKm, sweep.elevationDeg, siteKm)
  const gate = Math.round((rangeKm - sweep.firstGateKm) / sweep.gateKm)
  const beam = beams[Math.min(Math.floor((azimuthDeg / 360) * AZIMUTH_BINS), AZIMUTH_BINS - 1)]!
  const read = (): Reading => {
    if (gate < 0 || gate >= sweep.gateCount || beam === 0) return { kind: 'outside' }
    const code = sweep.raw[(beam - 1) * sweep.gateCount + gate]!
    if (code === BELOW_THRESHOLD) return { kind: 'none' }
    if (code === RANGE_FOLDED) return { kind: 'folded' }
    const bit = sweep.atLeastBit ?? 0
    return { kind: 'value', value: ((code & ~bit) - sweep.offset) / sweep.scale, ...(code & bit ? { atLeast: true as const } : {}) }
  }
  const limitMs = beam === 0 ? undefined : sweep.nyquistMs?.[beam - 1]
  const limit = limitMs !== undefined && Number.isFinite(limitMs) && limitMs > 0 ? { limitMs } : {}
  return { reading: read(), rangeKm, groundKm, azimuthDeg, heightKm: beamHeightKm(rangeKm, sweep.elevationDeg, siteKm), ...limit }
}

/** The cell of a grid under a point. */
export function sampleGrid(grid: Grid, { lat, lon }: LatLon): Reading {
  const col = Math.floor((((lon - grid.west) % 360) + 360) % 360 / grid.stepDeg)
  const row = Math.floor((grid.north - lat) / grid.stepDeg)
  if (row < 0 || row >= grid.rows || col >= grid.cols) return { kind: 'outside' }
  const code = grid.raw[row * grid.cols + col]!
  if (code === UNCOVERED) return { kind: 'uncovered' }
  return code === BELOW_THRESHOLD ? { kind: 'none' } : { kind: 'value', value: (code - grid.offset) / grid.scale }
}
