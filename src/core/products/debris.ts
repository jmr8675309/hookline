/**
 * Possible tornado debris. Lofted debris is large, jagged and tumbling, so the two
 * polarizations disagree (low CC), the echo is strong, and ZDR averages out near 0.
 * That alone also fits hail, clutter and birds, so there must be a couplet too: wind
 * toward and away from the radar side by side.
 *
 * The signs are those of Ryzhkov et al. (2005, J. Appl. Meteor. 44): CC under 0.8, ZDR
 * under 0.5 dB, over 45 dBZ, at a vortex. Later work takes echoes from 30 dBZ (Van Den
 * Broeke and Jauernic 2014, J. Appl. Meteor. Climatol. 53). Large hail casts
 * a false spike of low CC straight behind it (Kumjian 2013, J. Operational Meteor. 1). The
 * other limits here are our own, chosen on real scans with and without tornadoes.
 */
import { beamHeightKm } from '../geometry'
import { AZIMUTH_BINS, buildAzimuthIndex } from '../sweep-texture'
import type { MomentSweep } from '../types'

export interface DebrisInput {
  ref: MomentSweep
  rho: MomentSweep
  zdr: MomentSweep | null
  /** Dealiased velocity. Without it nothing is flagged. */
  clean: MomentSweep | null
}

export interface DebrisSpot {
  azDeg: number
  km: number
  level: 1 | 2
  /** All flagged gates that belong to it. */
  gates: number
  minRho: number
  maxDbz: number
}

/** One patch of strong echo with low CC, and what was measured in and around it. */
export interface DebrisPatch {
  azDeg: number
  km: number
  gates: number
  beams: number
  areaKm2: number
  /** Size along the beam and across it. */
  longKm: number
  wideKm: number
  minRho: number
  midRho: number
  maxDbz: number
  midDbz: number
  /** Null when there is no ZDR here. */
  midZdr: number | null
  /** Share of the area around it that is plain rain or hail with high CC. */
  rainAround: number
  /** Share of the strong echo behind it, on the same beams, that also has low CC. */
  lowBehind: number
  /** The strongest echo just in front of it, on the middle one of its beams. Very strong means hail, which casts a false spike of low CC behind it. */
  dbzInFront: number
  /** Share of all strong echo at this distance from the radar that has low CC. */
  lowInRing: number
  /** Null when there is too little velocity here. */
  wind: { couplet: Couplet; still: number } | null
  /** Places in the gates of the CC sweep. */
  cells: number[]
}

/** The strongest turning in or beside a patch, in m/s. */
export interface Couplet {
  /** Mean wind on one side less that on the other, each over about 1 km. Above 0 turns counterclockwise. */
  difference: number
  /** How far the weaker side departs from the wind around the storm. A gust front or a still tower has one side only. */
  weakerSide: number
  /** The same difference 3 to 5 km out, as a share of the one close by. Near 1 along a wind shift line, lower at a tornado. */
  farShare: number
}

/** Raw 2 is value 1 and raw 3 is value 2, because raw 1 means folded. */
const OFFSET = 1

/** The noise and clutter next to the radar say nothing. */
const MIN_KM = 5
/** Farther out a beam is wider than most tornadoes and their couplets. */
const MAX_KM = 130
/** Debris is rarely lofted higher, and up there melting snow and hail look the same. */
const MAX_HEIGHT_KM = 3
const MIN_DBZ = 30
/** A patch starts from gates under the published limit, and takes in neighbors a little above it. */
const CORE_RHO = 0.8
const EDGE_RHO = 0.85
const RAIN_RHO = 0.95
/** Under this the velocity is mostly noise. */
const WIND_DBZ = 20

const MIN_GATES = 8
const MIN_BEAMS = 3
const MAX_AREA_KM2 = 45

const AROUND_KM = 6
const AROUND_STEP_KM = 0.25
/** Closer than this the couplet itself would count as surroundings. */
const AMBIENT_FROM_KM = 2
const IN_FRONT_KM = 5
const BEHIND_FROM_KM = 1
const BEHIND_TO_KM = 11
/** How far past the edge of a patch the couplet may lie. The wind is measured up to half a minute later. */
const COUPLET_MARGIN_KM = 1.25
const COUPLET_SIDE_KM = 1
const FAR_FROM_KM = 3
const FAR_TO_KM = 5
/** Ground and buildings stand still. */
const STILL_MS = 1.6

/** Patches this close are taken for one tornado. */
const SAME_TORNADO_KM = 6

const RAD = Math.PI / 180

export function findDebris(input: DebrisInput, siteKm: number): { sweep: MomentSweep; spots: DebrisSpot[] } {
  const { rho } = input
  const raw = new Uint16Array(rho.raw.length)
  const spots: DebrisSpot[] = []
  for (const patch of measurePatches(input, siteKm)) {
    const level = gradePatch(patch)
    if (level === 0) continue
    for (const cell of patch.cells) raw[cell] = level + OFFSET
    const { azDeg, km, gates, minRho, maxDbz } = patch
    spots.push({ azDeg, km, level, gates, minRho, maxDbz })
  }
  return { sweep: { ...rho, moment: 'DEBRIS', scale: 1, offset: OFFSET, raw }, spots: onePerTornado(spots) }
}

/** Debris around one tornado often falls apart into a few patches. The best one stands for all. */
function onePerTornado(spots: DebrisSpot[]): DebrisSpot[] {
  const kept: DebrisSpot[] = []
  for (const spot of spots.sort((a, b) => b.level - a.level || b.gates - a.gates)) {
    const main = kept.find((k) => distanceKm(k, spot) < SAME_TORNADO_KM)
    if (!main) {
      kept.push({ ...spot })
      continue
    }
    main.gates += spot.gates
    main.minRho = Math.min(main.minRho, spot.minRho)
    main.maxDbz = Math.max(main.maxDbz, spot.maxDbz)
  }
  return kept
}

const distanceKm = (a: DebrisSpot, b: DebrisSpot): number =>
  Math.hypot(a.km * Math.sin(a.azDeg * RAD) - b.km * Math.sin(b.azDeg * RAD), a.km * Math.cos(a.azDeg * RAD) - b.km * Math.cos(b.azDeg * RAD))

/** 0 is not debris. Each line of the first test turns away things that are often mistaken for it. */
export function gradePatch(p: DebrisPatch): 0 | 1 | 2 {
  if (!p.wind) return 0
  const { couplet: { difference, weakerSide, farShare }, still } = p.wind
  const zdr = p.midZdr ?? 0
  if (
    p.midRho > 0.78 || p.midDbz < 40 || p.maxDbz < 50 || // melting snow, birds, thin edges of echo
    zdr > 1.75 || zdr < -2 || // big drops, melting hail, wind farms
    p.rainAround < 0.02 || // birds, ships and wind farms in clear air
    p.lowInRing > 0.5 || // the melting layer
    p.lowBehind > 0.65 || p.longKm > 4 * p.wideKm || // streaks behind heavy cores
    (p.dbzInFront >= 60 && p.dbzInFront > p.midDbz + 15) || // the false spike behind very large hail
    p.wideKm > 10 || // hail cores far away
    still > 0.5 || // the ground
    Math.abs(difference) < 20 || weakerSide < 7 // hail without rotation
  ) return 0
  const typical = p.midZdr !== null && Math.abs(zdr) <= 1.25 && farShare < 0.9 && p.rainAround >= 0.05
  const clearDebris = p.gates >= 20 && p.midRho <= 0.72 && p.maxDbz >= 55 && difference >= 25 && weakerSide >= 10
  // Far away one gate holds debris and rain together, so CC falls less. A violent couplet makes up for it.
  const violent = p.gates >= 12 && difference >= 40 && weakerSide >= 18
  return typical && (clearDebris || violent) ? 2 : 1
}

/** Every patch small enough to be debris. Exported so that the limits can be checked against real scans. */
export function measurePatches({ ref, rho, zdr, clean }: DebrisInput, siteKm: number): DebrisPatch[] {
  const { gateCount, firstGateKm, gateKm, azimuthsDeg, azWidthDeg } = rho
  const rows = azimuthsDeg.length
  const [refAt, rhoAt] = [reader(ref), reader(rho)]
  const zdrAt = zdr && reader(zdr)
  const cleanAt = clean && reader(clean)

  const from = Math.max(0, Math.ceil((MIN_KM - firstGateKm) / gateKm))
  const farthest = Math.min(gateCount, Math.floor((MAX_KM - firstGateKm) / gateKm) + 1)
  let to = from
  while (to < farthest && beamHeightKm(firstGateKm + to * gateKm, rho.elevationDeg, siteKm) - siteKm <= MAX_HEIGHT_KM) to++

  // Neighbors are found in order of azimuth, because beams are stored in the order they were scanned.
  const order = Array.from(azimuthsDeg.keys()).sort((a, b) => azimuthsDeg[a]! - azimuthsDeg[b]!)
  const touchesNext = order.map((row, i) => {
    const gap = azimuthsDeg[order[(i + 1) % rows]!]! - azimuthsDeg[row]!
    return (gap + 360) % 360 <= 1.6 * azWidthDeg
  })

  // 1 is an edge gate and 2 a core gate.
  const mark = new Uint8Array(rows * gateCount)
  const strongAt = new Uint32Array(gateCount)
  const lowAt = new Uint32Array(gateCount)
  const refGate = Int32Array.from({ length: gateCount }, (_, g) => refAt.gate(firstGateKm + g * gateKm))
  const strongCode = Math.max(2, ref.offset + MIN_DBZ * ref.scale)
  const edgeCode = rho.offset + EDGE_RHO * rho.scale
  const coreCode = rho.offset + CORE_RHO * rho.scale
  for (let i = 0; i < rows; i++) {
    const row = order[i]!
    const refRow = refAt.row(azimuthsDeg[row]!)
    if (refRow < 0) continue
    for (let g = from; g < to; g++) {
      const rg = refGate[g]!
      if (rg < 0 || rg >= ref.gateCount || ref.raw[refRow * ref.gateCount + rg]! < strongCode) continue
      const code = rho.raw[row * gateCount + g]!
      if (code < 2) continue
      strongAt[g]!++
      if (code >= edgeCode) continue
      lowAt[g]!++
      mark[i * gateCount + g] = code < coreCode ? 2 : 1
    }
  }

  const patches: DebrisPatch[] = []
  const stack: number[] = []
  for (let i = 0; i < rows; i++) {
    for (let g = from; g < to; g++) {
      if (mark[i * gateCount + g] !== 2) continue
      const cells = flood(mark, i * gateCount + g, stack, rows, gateCount, touchesNext)
      if (cells.length < MIN_GATES) continue
      const patch = measure(cells)
      if (patch) patches.push(patch)
    }
  }
  return patches

  function measure(cells: number[]): DebrisPatch | null {
    let [x, y, areaKm2, first, last] = [0, 0, 0, gateCount, 0]
    /** Each beam with its nearest gate. */
    const beams = new Map<number, number>()
    const [rhos, dbzs, zdrs]: [number[], number[], number[]] = [[], [], []]
    for (const cell of cells) {
      const i = Math.floor(cell / gateCount)
      const g = cell % gateCount
      const km = firstGateKm + g * gateKm
      areaKm2 += km * azWidthDeg * RAD * gateKm
      beams.set(i, Math.min(g, beams.get(i) ?? g))
      if (g < first) first = g
      if (g > last) last = g
      const az = azimuthsDeg[order[i]!]!
      x += Math.sin(az * RAD) * km
      y += Math.cos(az * RAD) * km
      rhos.push((rho.raw[order[i]! * gateCount + g]! - rho.offset) / rho.scale)
      dbzs.push(refAt.value(az, km))
      const d = zdrAt ? zdrAt.value(az, km) : NaN
      if (!Number.isNaN(d)) zdrs.push(d)
    }
    if (beams.size < MIN_BEAMS || areaKm2 > MAX_AREA_KM2) return null
    x /= cells.length
    y /= cells.length
    const km = Math.hypot(x, y)
    const azDeg = azimuthOf(x, y)
    const longKm = (last - first + 1) * gateKm
    const wideKm = beams.size * azWidthDeg * RAD * km

    // Surroundings, on an even grid so that near and far count the same.
    let [spots, rain, windSum, windCount] = [0, 0, 0, 0]
    for (let dx = -AROUND_KM; dx <= AROUND_KM; dx += AROUND_STEP_KM) {
      for (let dy = -AROUND_KM; dy <= AROUND_KM; dy += AROUND_STEP_KM) {
        const away = Math.hypot(dx, dy)
        if (away > AROUND_KM) continue
        spots++
        const az = azimuthOf(x + dx, y + dy)
        const range = Math.hypot(x + dx, y + dy)
        const dbz = refAt.value(az, range)
        if (!(dbz >= WIND_DBZ)) continue
        if (dbz >= MIN_DBZ && rhoAt.value(az, range) >= RAIN_RHO) rain++
        const v = cleanAt && away > AMBIENT_FROM_KM ? cleanAt.value(az, range) : NaN
        if (Number.isNaN(v)) continue
        windSum += v
        windCount++
      }
    }

    let [behind, lowBehind, strong, low] = [0, 0, 0, 0]
    const fronts: number[] = []
    for (const [i, nearest] of beams) {
      const az = azimuthsDeg[order[i]!]!
      let front = -Infinity
      for (let g = Math.max(0, nearest - Math.round(IN_FRONT_KM / gateKm)); g < nearest; g++) {
        const dbz = refAt.value(az, firstGateKm + g * gateKm)
        if (dbz > front) front = dbz
      }
      fronts.push(front)
      const start = last + Math.round(BEHIND_FROM_KM / gateKm)
      const end = Math.min(gateCount, last + Math.round(BEHIND_TO_KM / gateKm))
      for (let g = start; g < end; g++) {
        const code = rho.raw[order[i]! * gateCount + g]!
        if (code < 2 || !(refAt.value(az, firstGateKm + g * gateKm) >= MIN_DBZ)) continue
        behind++
        if (code < rho.offset + 0.9 * rho.scale) lowBehind++
      }
    }
    for (let g = first; g <= last; g++) {
      strong += strongAt[g]!
      low += lowAt[g]!
    }
    return {
      azDeg, km, gates: cells.length, beams: beams.size, areaKm2, longKm, wideKm,
      minRho: Math.min(...rhos), midRho: median(rhos), maxDbz: Math.max(...dbzs), midDbz: median(dbzs),
      midZdr: zdrs.length > 0 ? median(zdrs) : null,
      rainAround: rain / spots,
      lowBehind: behind >= 10 ? lowBehind / behind : 0,
      dbzInFront: median(fronts),
      // The patch itself does not make a ring.
      lowInRing: strong > cells.length ? (low - cells.length) / (strong - cells.length) : 0,
      wind: windCount >= 20 ? measureWind(cells, azDeg, km, longKm, wideKm, windSum / windCount) : null,
      cells: cells.map((cell) => order[Math.floor(cell / gateCount)]! * gateCount + (cell % gateCount)),
    }
  }

  function measureWind(cells: number[], azDeg: number, km: number, longKm: number, wideKm: number, ambient: number): DebrisPatch['wind'] {
    let [seen, still] = [0, 0]
    for (const cell of cells) {
      const v = cleanAt!.value(azimuthsDeg[order[Math.floor(cell / gateCount)]!]!, firstGateKm + (cell % gateCount) * gateKm)
      if (Number.isNaN(v)) continue
      seen++
      if (Math.abs(v) < STILL_MS) still++
    }
    // Folded or missing in most of the patch: no telling.
    if (seen < cells.length / 3) return null
    const couplet = findCouplet(clean!, cleanAt!, refAt, azDeg, km, longKm / 2 + COUPLET_MARGIN_KM, wideKm / 2 + COUPLET_MARGIN_KM, ambient)
    return couplet && { couplet, still: still / seen }
  }
}

/** Takes one connected patch out of `mark`. Beams 0 and `rows` - 1 are neighbors. */
function flood(mark: Uint8Array, start: number, stack: number[], rows: number, gateCount: number, touchesNext: boolean[]): number[] {
  const cells: number[] = []
  mark[start] = 0
  stack.push(start)
  while (stack.length > 0) {
    const cell = stack.pop()!
    cells.push(cell)
    const i = Math.floor(cell / gateCount)
    const g = cell % gateCount
    for (let di = -1; di <= 1; di++) {
      const next = (i + di + rows) % rows
      if (di !== 0 && !touchesNext[di > 0 ? i : next]) continue
      for (let h = Math.max(0, g - 1); h <= Math.min(gateCount - 1, g + 1); h++) {
        const to = next * gateCount + h
        if (mark[to] === 0) continue
        mark[to] = 0
        stack.push(to)
      }
    }
  }
  return cells
}

/**
 * Compares the mean wind on both sides of every beam near a patch, over three gates and
 * about 1 km to each side. Means, because single gates in a tornado, or over a wind farm,
 * are too noisy to trust. Keeps the place where the weaker side departs the most.
 */
function findCouplet(
  clean: MomentSweep, cleanAt: Reader, refAt: Reader,
  azDeg: number, km: number, halfLongKm: number, halfWideKm: number, ambient: number
): Couplet | null {
  const beamKm = km * clean.azWidthDeg * RAD
  const side = Math.max(1, Math.round(COUPLET_SIDE_KM / beamKm))
  const half = Math.ceil(halfWideKm / beamKm)
  const width = 2 * (half + side)
  const from = Math.max(1, cleanAt.gate(km - halfLongKm))
  const to = Math.min(clean.gateCount - 2, cleanAt.gate(km + halfLongKm))
  /** Running totals from left to right, per range. Each has one more entry than there are beams. */
  const sums = new Float64Array(width + 1)
  const counts = new Uint16Array(width + 1)
  let [difference, weakerSide, bestAz, bestKm] = [0, -Infinity, 0, 0]
  for (let g = from; g <= to; g++) {
    for (let i = 0; i < width; i++) {
      const az = azDeg + (i - half - side + 0.5) * clean.azWidthDeg
      let [sum, count] = [0, 0]
      for (let h = g - 1; h <= g + 1; h++) {
        const range = clean.firstGateKm + h * clean.gateKm
        const v = cleanAt.value(az, range)
        if (Number.isNaN(v) || !(refAt.value(az, range) >= WIND_DBZ)) continue
        sum += v
        count++
      }
      sums[i + 1] = sums[i]! + sum
      counts[i + 1] = counts[i]! + count
    }
    for (let i = side; i <= width - side; i++) {
      const [n1, n2] = [counts[i]! - counts[i - side]!, counts[i + side]! - counts[i]!]
      if (n1 < 1.5 * side || n2 < 1.5 * side) continue
      const left = (sums[i]! - sums[i - side]!) / n1 - ambient
      const right = (sums[i + side]! - sums[i]!) / n2 - ambient
      const weaker = Math.max(Math.min(right, -left), Math.min(left, -right))
      if (weaker <= weakerSide) continue
      difference = right - left
      weakerSide = weaker
      bestAz = azDeg + (i - half - side) * clean.azWidthDeg
      bestKm = clean.firstGateKm + g * clean.gateKm
    }
  }
  if (weakerSide === -Infinity) return null

  const meanAway = (sign: number): number => {
    let [sum, count] = [0, 0]
    for (let away = FAR_FROM_KM; away <= FAR_TO_KM; away += beamKm) {
      for (let h = -1; h <= 1; h++) {
        const [az, range] = [bestAz + (sign * away) / bestKm / RAD, bestKm + h * clean.gateKm]
        const v = cleanAt.value(az, range)
        if (Number.isNaN(v) || !(refAt.value(az, range) >= WIND_DBZ)) continue
        sum += v
        count++
      }
    }
    return count > 0 ? sum / count : NaN
  }
  // With no wind on one side out there it cannot be told, so it does not count against the patch.
  const far = meanAway(1) - meanAway(-1)
  return { difference, weakerSide, farShare: Number.isNaN(far) ? 0 : far / difference }
}

interface Reader {
  /** Which beam looks this way, or -1. */
  row(azDeg: number): number
  gate(km: number): number
  /** NaN where there is no value. */
  value(azDeg: number, km: number): number
}

function reader(s: MomentSweep): Reader {
  const beams = buildAzimuthIndex(s.azimuthsDeg, s.azWidthDeg)
  const row = (azDeg: number) => beams[Math.floor((((azDeg % 360) + 360) % 360) / 360 * AZIMUTH_BINS) % AZIMUTH_BINS]! - 1
  const gate = (km: number) => Math.round((km - s.firstGateKm) / s.gateKm)
  return {
    row,
    gate,
    value(azDeg, km) {
      const [r, g] = [row(azDeg), gate(km)]
      if (r < 0 || g < 0 || g >= s.gateCount) return NaN
      const code = s.raw[r * s.gateCount + g]!
      return code < 2 ? NaN : (code - s.offset) / s.scale
    },
  }
}

const azimuthOf = (x: number, y: number): number => (Math.atan2(x, y) / RAD + 360) % 360

function median(values: number[]): number {
  return values.sort((a, b) => a - b)[values.length >> 1]!
}
