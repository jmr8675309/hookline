/** Products worked out from the moments of one Level 2 scan. */
import { groundRangeKm, slantRangeKm } from '../geometry'
import { AZIMUTH_BINS, buildAzimuthIndex } from '../sweep-texture'
import { RANGE_FOLDED, type MomentSweep } from '../types'

const rad = (deg: number): number => (deg * Math.PI) / 180

// --- Storm relative velocity ---

/** Steps of 0.1 m/s, so that shifting a beam adds no visible rounding. */
const SRV_SCALE = 10

/**
 * Velocity as seen by someone moving with the storms. `fromDeg` is where the
 * storms come from, as with wind. The input must be free of aliasing.
 * Source: Brown and Wood 2007, "A Guide for Interpreting Doppler Velocity Patterns", 2nd edition, NOAA/NSSL:
 * the part of the storm motion along the beam is taken out (section 4.3), and that part follows a sine curve
 * around the radar (section 1.2b). The cosine of the elevation angle is our own geometry: storms move level,
 * and the beam points up by that angle.
 */
export function stormRelative(clean: MomentSweep, motion: { fromDeg: number; ms: number }): MomentSweep {
  const { nyquistMs: _, ...rest } = clean
  const { azimuthsDeg, gateCount, raw } = clean
  const level = motion.ms * Math.cos(rad(clean.elevationDeg))
  // The slowest input code, moved down by the full storm speed, still lands on 2.
  const offset = 2 + Math.ceil(((clean.offset - 2) / clean.scale + Math.abs(motion.ms)) * SRV_SCALE)
  const out = new Uint16Array(raw.length)
  const ratio = SRV_SCALE / clean.scale
  for (let row = 0; row < azimuthsDeg.length; row++) {
    const shift = level * Math.cos(rad(azimuthsDeg[row]! - motion.fromDeg)) * SRV_SCALE + offset - clean.offset * ratio
    for (let i = row * gateCount; i < (row + 1) * gateCount; i++) {
      const code = raw[i]!
      out[i] = code <= RANGE_FOLDED ? code : Math.round(code * ratio + shift)
    }
  }
  return { ...rest, moment: 'SRV', scale: SRV_SCALE, offset, raw: out }
}

// --- Composite reflectivity ---

const CELL_KM = 0.25
const CELL_DEG = 0.5
const CELL_BEAMS = 360 / CELL_DEG
const REACH_KM = 460
/** Weather fills more than one gate. An echo whose neighbors are all this much weaker, or empty, is not weather. */
const LONE_DB = 20

/**
 * The strongest echo at any height over each spot, as in the NWS definition (weather.gov/bmx/radar_aboutnwsradar_whatitshows). Pass one reflectivity sweep per
 * tilt. When the radar repeats a tilt, its first full sweep comes closest to the
 * official composite. The result has the scale of the first sweep in the list.
 *
 * The map places a gate by its distance along the beam. At elevation 0 a beam still
 * runs above the curved ground, so 460.0 km over the ground is 460.5 km along it.
 * The cells here are even steps along such a beam, and each tilt is read at the
 * ground distance where the map will draw the cell.
 */
export function composite(reflectivities: readonly MomentSweep[], siteKm: number): MomentSweep {
  const first = reflectivities[0]
  if (!first) throw new Error('A composite needs at least one reflectivity sweep')
  const { scale, offset } = first
  const cells = Math.ceil(slantRangeKm(REACH_KM, 0, siteKm) / CELL_KM)
  const edgesKm = Float64Array.from({ length: cells + 1 }, (_, i) => groundRangeKm(i * CELL_KM, 0, siteKm))
  const raw = new Uint16Array(CELL_BEAMS * cells)

  for (const sweep of reflectivities) {
    const { gateCount } = sweep
    const codes = translation(sweep, scale, offset)
    const beams = buildAzimuthIndex(sweep.azimuthsDeg, sweep.azWidthDeg)
    const { from, to } = gatesPerCell(sweep, edgesKm, siteKm)
    // High tilts leave the weather long before the edge of the picture.
    let end = cells
    while (end > 0 && from[end - 1]! > to[end - 1]!) end--
    for (let beam = 0; beam < CELL_BEAMS; beam++) {
      const row = beams[((beam + 0.5) * AZIMUTH_BINS) / CELL_BEAMS]! - 1
      if (row < 0) continue
      for (let cell = 0; cell < end; cell++) {
        const at = beam * cells + cell
        for (let gate = from[cell]!; gate <= to[cell]!; gate++) {
          const code = codes[sweep.raw[row * gateCount + gate]!]!
          // Few gates get this far, so looking around them costs little.
          if (code > raw[at]! && !isLone(sweep, row, gate)) raw[at] = code
        }
      }
    }
  }

  return {
    moment: 'CREF',
    elevationDeg: 0,
    sinceMs: reflectivities.reduce((first, s) => Math.min(first, s.startMs), Infinity),
    startMs: reflectivities.reduce((latest, s) => Math.max(latest, s.startMs), -Infinity),
    azimuthsDeg: Float32Array.from({ length: CELL_BEAMS }, (_, i) => (i + 0.5) * CELL_DEG),
    azWidthDeg: CELL_DEG,
    gateCount: cells,
    firstGateKm: CELL_KM / 2,
    gateKm: CELL_KM,
    scale,
    offset,
    raw,
  }
}

/** From the codes of one sweep to those of the composite. States become 0. */
function translation(sweep: MomentSweep, scale: number, offset: number): Uint16Array {
  let top = RANGE_FOLDED
  for (const code of sweep.raw) if (code > top) top = code
  const codes = new Uint16Array(top + 1)
  for (let code = 2; code <= top; code++) {
    codes[code] = Math.min(65535, Math.max(2, Math.round(((code - sweep.offset) / sweep.scale) * scale + offset)))
  }
  return codes
}

/** First and last gate over each cell. A cell between two gate centers gets the nearest. */
function gatesPerCell(sweep: MomentSweep, edgesKm: Float64Array, siteKm: number): { from: Int32Array; to: Int32Array } {
  const { elevationDeg, firstGateKm, gateKm, gateCount } = sweep
  const cells = edgesKm.length - 1
  const from = new Int32Array(cells)
  const to = new Int32Array(cells)
  const gateAt = (groundKm: number) => (slantRangeKm(groundKm, elevationDeg, siteKm) - firstGateKm) / gateKm
  let low = gateAt(edgesKm[0]!)
  for (let cell = 0; cell < cells; cell++) {
    const high = gateAt(edgesKm[cell + 1]!)
    const nearest = Math.round((low + high) / 2)
    from[cell] = Math.max(0, Math.min(Math.ceil(low), nearest))
    to[cell] = Math.min(gateCount - 1, Math.max(Math.ceil(high) - 1, nearest))
    low = high
  }
  return { from, to }
}

function isLone({ raw, gateCount, scale, azimuthsDeg }: MomentSweep, row: number, gate: number): boolean {
  const rows = azimuthsDeg.length
  const enough = Math.max(2, raw[row * gateCount + gate]! - LONE_DB * scale)
  for (let r = -1; r <= 1; r++) {
    const start = ((row + r + rows) % rows) * gateCount
    for (let g = Math.max(0, gate - 1); g <= Math.min(gateCount - 1, gate + 1); g++) {
      if ((r !== 0 || g !== gate) && raw[start + g]! >= enough) return false
    }
  }
  return true
}

// --- Azimuthal shear ---

const SHEAR_SCALE = 10
/** Leaves room for 100 per 1000 s either way. The strongest tornadoes we checked reach about 45. */
const SHEAR_OFFSET = 1002
/** Size of the patch around each gate, picked by comparing with NOAA's MRMS shear. Far away three beams are wider than this. */
const PATCH_ACROSS_KM = 2.5
const PATCH_ALONG_KM = 0.75
/** Close in, plain straight wind looks like shear, because the beams fan out. */
const SHEAR_FROM_KM = 5
/** Share of the patch that must hold a value. */
const PATCH_FILLED = 0.75
/** Where speeds scatter more than this around the fit, the slope must stand out from the scatter. */
const RAGGED_MS = 5
const STANDS_OUT = 2
/** Below this there is too little rain to trust the speeds, and wrong ones look like strong spin. */
const STORM_DBZ = 20

/**
 * How fast velocity changes from beam to beam, in 0.001 per second. Fits a tilted
 * plane to the speeds in a patch around each gate (linear least squares, Smith and
 * Elmore 2004) and keeps its slope across the beams. Beams count clockwise, so wind
 * that grows more outbound that way turns counterclockwise, which is positive here.
 * Given the reflectivity of the same tilt as `echo`, only gates inside storms are kept.
 */
export function azimuthalShear(clean: MomentSweep, echo?: MomentSweep): MomentSweep {
  const { nyquistMs: _, ...rest } = clean
  const { azimuthsDeg, azWidthDeg, gateCount, gateKm, firstGateKm, scale, offset, raw } = clean
  const beams = azimuthsDeg.length
  const out = new Uint16Array(raw.length)
  const ring = Uint16Array.from(azimuthsDeg.keys()).sort((a, b) => azimuthsDeg[a]! - azimuthsDeg[b]!)
  const along = Math.max(1, Math.round((PATCH_ALONG_KM / gateKm - 1) / 2))
  const flat = Math.cos(rad(clean.elevationDeg))
  const firstGate = Math.max(along, Math.ceil((SHEAR_FROM_KM - firstGateKm) / gateKm))

  // Beams on either side at each gate, which shrinks with distance.
  const across = Uint16Array.from({ length: gateCount }, (_, gate) => {
    const beamKm = (firstGateKm + gate * gateKm) * flat * rad(azWidthDeg)
    return Math.min(beams >> 1, Math.max(1, Math.round((PATCH_ACROSS_KM / beamKm - 1) / 2)))
  })
  const widest = across[firstGate] ?? 0
  const isStorm = echo && stormMask(clean, echo)
  const starts = new Int32Array(2 * widest + 1)
  const angles = new Float64Array(2 * widest + 1)

  for (let center = 0; center < beams; center++) {
    const row = ring[center]!
    for (let k = -widest; k <= widest; k++) {
      const other = ring[(((center + k) % beams) + beams) % beams]!
      const turn = ((azimuthsDeg[other]! - azimuthsDeg[row]! + 540) % 360) - 180
      // Where beams are missing, the next one in the ring lies too far away.
      starts[k + widest] = Math.abs(turn) <= (Math.abs(k) + 0.5) * azWidthDeg ? other * gateCount : -1
      angles[k + widest] = rad(turn)
    }
    for (let gate = firstGate; gate < gateCount - along; gate++) {
      if (raw[row * gateCount + gate]! <= RANGE_FOLDED || (isStorm && !isStorm(row, gate))) continue
      const half = across[gate]!
      let n = 0, s = 0, r = 0, u = 0, ss = 0, rr = 0, sr = 0, su = 0, ru = 0, uu = 0
      for (let k = widest - half; k <= widest + half; k++) {
        const start = starts[k]!
        if (start < 0) continue
        const a = angles[k]!
        for (let g = -along; g <= along; g++) {
          const code = raw[start + gate + g]!
          if (code <= RANGE_FOLDED) continue
          const v = code - offset
          n++
          s += a; r += g; u += v
          ss += a * a; rr += g * g; sr += a * g
          su += a * v; ru += g * v; uu += v * v
        }
      }
      if (n < PATCH_FILLED * (2 * half + 1) * (2 * along + 1)) continue
      ss -= (s * s) / n; rr -= (r * r) / n; sr -= (s * r) / n
      su -= (s * u) / n; ru -= (r * u) / n; uu -= (u * u) / n
      const spread = ss * rr - sr * sr
      if (!(spread > 1e-12)) continue
      const slope = (su * rr - ru * sr) / spread
      const slopeAlong = (ru * ss - su * sr) / spread
      const scatter = Math.max(0, uu - slope * su - slopeAlong * ru) / (n - 3)
      if (scatter > (RAGGED_MS * scale) ** 2 && slope * slope < STANDS_OUT ** 2 * scatter * (rr / spread)) continue
      // From codes per radian to m/s per km.
      const shear = slope / scale / ((firstGateKm + gate * gateKm) * flat)
      out[row * gateCount + gate] = Math.min(2 * SHEAR_OFFSET - 2, Math.max(2, Math.round(shear * SHEAR_SCALE + SHEAR_OFFSET)))
    }
  }
  return { ...rest, moment: 'SHEAR', scale: SHEAR_SCALE, offset: SHEAR_OFFSET, raw: out }
}

/** Tells whether a velocity gate lies in echo of at least `STORM_DBZ`. Both sweeps look at the same angle. */
function stormMask(clean: MomentSweep, echo: MomentSweep): (row: number, gate: number) => boolean {
  const beams = buildAzimuthIndex(echo.azimuthsDeg, echo.azWidthDeg)
  const starts = Array.from(clean.azimuthsDeg, (az) => (beams[Math.floor((az / 360) * AZIMUTH_BINS) % AZIMUTH_BINS]! - 1) * echo.gateCount)
  const gates = Int32Array.from({ length: clean.gateCount }, (_, i) => Math.round((clean.firstGateKm + i * clean.gateKm - echo.firstGateKm) / echo.gateKm))
  const enough = Math.max(2, STORM_DBZ * echo.scale + echo.offset)
  return (row, gate) => {
    const at = gates[gate]!
    return starts[row]! >= 0 && at >= 0 && at < echo.gateCount && echo.raw[starts[row]! + at]! >= enough
  }
}
