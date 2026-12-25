/**
 * Velocity dealiasing. A radar cannot tell a speed v from v plus or minus twice its
 * limit, so fast wind wraps around and shows the wrong way. Four steps undo that:
 *
 * 1. Wind by height, from the velocity azimuth display (Browning and Wexler 1968,
 *    J. Appl. Meteorol. 7, 105-113). It is fitted to the wrapped speeds as angles, where
 *    wrapping changes nothing.
 * 2. That wind is taken out, and what is left rarely wraps. It is cut into regions of like
 *    speed. Regions are joined longest border first, each border voting on how many wraps
 *    lie between its two sides. Working with regions follows the region based method of
 *    Py-ART (Helmus and Collis 2016, J. Open Res. Softw. 4, e25). The code is our own.
 * 3. Each joined group moves by whole wraps to sit closest to the wind around it.
 * 4. Single gates beside a remaining jump may still move, which keeps tornadoes sharp.
 *
 * Only whole wraps are added, so every gate keeps its measured value apart from those.
 * Angles are 16-bit: a full wrap is 65536, so integer overflow does the wrapping.
 */
import { beamHeightKm } from '../geometry'
import type { MomentSweep } from '../types'

/** Codes of the result: steps of 0.01 m/s, from -300 m/s. */
const OUT_SCALE = 100
const OUT_OFFSET = 30002
/** 150 m/s, in codes. No wind is that fast, so such a gate is left empty. */
const FASTEST_OUT = 15000
const WRAP = 65536
const RAD = Math.PI / 180

/**
 * `others` are the other velocity sweeps of the same scan. They make the wind by height
 * more certain, above all when this sweep has echo on one side only.
 */
export function dealias(vel: MomentSweep, others: readonly MomentSweep[] = []): MomentSweep {
  const out: MomentSweep = { ...vel, moment: 'CLEAN', scale: OUT_SCALE, offset: OUT_OFFSET, raw: new Uint16Array(vel.raw.length) }
  delete out.nyquistMs
  const limits = vel.nyquistMs
  const wraps = limits && solveWraps(vel, limits, windByHeight([vel, ...others.filter((s) => s !== vel)]))
  const { gateCount } = vel
  const toOut = OUT_SCALE / vel.scale
  for (let i = 0, beam = 0; beam < vel.azimuthsDeg.length; beam++) {
    const wrap = limits ? 2 * limits[beam]! * OUT_SCALE : 0
    for (const end = i + gateCount; i < end; i++) {
      const code = vel.raw[i]!
      if (code < 2) {
        out.raw[i] = code
        continue
      }
      const speed = Math.round((code - vel.offset) * toOut + (wraps ? wraps[i]! * wrap : 0))
      out.raw[i] = Math.abs(speed) <= FASTEST_OUT ? speed + OUT_OFFSET : 0
    }
  }
  return out
}

// --- Wind by height ---

const LAYER_KM = 0.15
const LAYERS = 80
const SECTORS = 36
/** Fastest wind looked for, m/s each way. */
const FASTEST = 75
/** Rings close to the radar see one wind all the way round. Far ones span whole weather systems. */
const NEAR_KM = 60
/** Samples in a sector that count as full. */
const FULL_SECTOR = 12
/** Layers with echo in fewer sectors than this take the wind of the layers next to them. */
const MIN_COVERAGE = 4
/** Winds kept per layer, to choose from later. */
const GUESSES = 6
/** Sectors that a jump by the whole limit, from one layer to the next, costs. */
const JUMP_COST = 10
/** Per full sector. Settles the part of the wind that echo on one side only cannot show. */
const CALM_PULL = 0.01
const TURN = 1024
const COSINE = Float32Array.from({ length: TURN }, (_, i) => Math.cos((i / TURN) * 2 * Math.PI))

/** Toward the east and toward the north in m/s, per layer. */
interface Wind {
  u: Float32Array
  v: Float32Array
}

/** Sums of unit vectors per layer and sector, for sweeps that share a limit. */
interface Angles {
  limit: number
  re: Float32Array
  im: Float32Array
  n: Float32Array
}

interface Guess {
  u: number
  v: number
  score: number
}

/**
 * Finds the best few winds of each layer by themselves, then the path through them that
 * changes least from layer to layer.
 */
function windByHeight(sweeps: readonly MomentSweep[]): Wind {
  const groups: Angles[] = []
  for (const sweep of sweeps) if (sweep.nyquistMs && sweep.elevationDeg < 20) addAngles(sweep, groups)
  const wind = { u: new Float32Array(LAYERS), v: new Float32Array(LAYERS) }
  if (groups.length === 0) return wind
  const limit = Math.min(...groups.map((g) => g.limit))

  const layers: { layer: number; guesses: Guess[]; from: number[] }[] = []
  for (let layer = 0; layer < LAYERS; layer++) {
    const sectors = usedSectors(groups, layer)
    if (sectors.coverage < MIN_COVERAGE) continue
    const guesses = guessWinds(sectors, limit / 2.5)
    const before = layers.at(-1)
    const from = guesses.map((guess) => {
      let best = -1
      let bestScore = 0
      before?.guesses.forEach((old, i) => {
        const apart = ((guess.u - old.u) ** 2 + (guess.v - old.v) ** 2) / (limit ** 2 * (layer - before.layer))
        const score = old.score - JUMP_COST * apart
        if (best < 0 || score > bestScore) { best = i; bestScore = score }
      })
      guess.score += bestScore
      return best
    })
    layers.push({ layer, guesses, from })
  }

  let pick = -1
  let above = -1
  for (const { layer, guesses, from } of layers.reverse()) {
    if (pick < 0) guesses.forEach((g, i) => { if (pick < 0 || g.score > guesses[pick]!.score) pick = i })
    const { u, v } = guesses[pick]!
    for (let l = layer; l < (above < 0 ? LAYERS : above); l++) {
      const part = above < 0 ? 0 : (l - layer) / (above - layer)
      wind.u[l] = u + part * (above < 0 ? 0 : wind.u[above]! - u)
      wind.v[l] = v + part * (above < 0 ? 0 : wind.v[above]! - v)
    }
    above = layer
    pick = from[pick]!
  }
  if (above > 0) {
    wind.u.fill(wind.u[above]!, 0, above)
    wind.v.fill(wind.v[above]!, 0, above)
  }
  return wind
}

function addAngles(sweep: MomentSweep, groups: Angles[]): void {
  const { gateCount, raw, scale, offset, elevationDeg } = sweep
  const gates: { g: number; at: number; weight: number }[] = []
  for (let g = 0; g < gateCount; g += 5) {
    const km = sweep.firstGateKm + g * sweep.gateKm
    const layer = Math.floor(beamHeightKm(km, elevationDeg, 0) / LAYER_KM)
    if (layer < LAYERS) gates.push({ g, at: layer * SECTORS, weight: 1 / (1 + (km / NEAR_KM) ** 4) })
  }
  const rowStep = sweep.azWidthDeg === 0.5 ? 2 : 1
  for (let b = 0; b < sweep.azimuthsDeg.length; b += rowStep) {
    const limit = sweep.nyquistMs![b]!
    let group = groups.find((g) => Math.abs(g.limit - limit) < 0.05)
    if (!group) {
      const room = () => new Float32Array(LAYERS * SECTORS)
      groups.push((group = { limit, re: room(), im: room(), n: room() }))
    }
    const { re, im, n } = group
    const sector = Math.floor((sweep.azimuthsDeg[b]! / 360) * SECTORS) % SECTORS
    const turn = TURN / (2 * limit * scale)
    for (const { g, at, weight } of gates) {
      const code = raw[b * gateCount + g]!
      if (code < 2) continue
      const angle = Math.round((code - offset) * turn)
      re[at + sector]! += weight * COSINE[angle & (TURN - 1)]!
      im[at + sector]! += weight * COSINE[(angle - TURN / 4) & (TURN - 1)]!
      n[at + sector]! += weight
    }
  }
}

/** One entry per limit and sector with echo: the summed vector, and turns per m/s of wind. */
interface Sectors {
  coverage: number
  re: Float32Array
  im: Float32Array
  east: Float32Array
  north: Float32Array
}

function usedSectors(groups: Angles[], layer: number): Sectors {
  let coverage = 0
  const re: number[] = []
  const im: number[] = []
  const east: number[] = []
  const north: number[] = []
  for (const { limit, re: sumRe, im: sumIm, n } of groups) for (let s = 0; s < SECTORS; s++) {
    const at = layer * SECTORS + s
    if (n[at]! < 0.1) continue
    const share = 1 / Math.max(n[at]!, FULL_SECTOR)
    const az = ((s + 0.5) * 2 * Math.PI) / SECTORS
    coverage += n[at]! * share
    re.push(sumRe[at]! * share)
    im.push(sumIm[at]! * share)
    east.push((Math.sin(az) * TURN) / (2 * limit))
    north.push((Math.cos(az) * TURN) / (2 * limit))
  }
  return { coverage, re: new Float32Array(re), im: new Float32Array(im), east: new Float32Array(east), north: new Float32Array(north) }
}

/** How well one wind explains a layer: near the coverage when it fits, near 0 when not. */
function scoreOf({ coverage, re, im, east, north }: Sectors, u: number, v: number): number {
  let score = -CALM_PULL * coverage * ((u * u + v * v) / 900)
  for (let i = 0; i < re.length; i++) {
    const angle = u * east[i]! + v * north[i]!
    score += re[i]! * COSINE[angle & (TURN - 1)]! + im[i]! * COSINE[(angle - TURN / 4) & (TURN - 1)]!
  }
  return score
}

/** The highest peaks on a grid of winds, each then made finer. */
function guessWinds(sectors: Sectors, step: number): Guess[] {
  const reach = Math.ceil(FASTEST / step)
  const side = 2 * reach + 3
  const grid = new Float32Array(side * side).fill(-Infinity)
  for (let i = 1; i < side - 1; i++) for (let j = 1; j < side - 1; j++)
    grid[i * side + j] = scoreOf(sectors, (i - reach - 1) * step, (j - reach - 1) * step)
  const peaks: Guess[] = []
  for (let i = 1; i < side - 1; i++) for (let j = 1; j < side - 1; j++) {
    const at = i * side + j
    const score = grid[at]!
    if (score <= 0 || (peaks.length === GUESSES && score <= peaks.at(-1)!.score)) continue
    if (score < grid[at - 1]! || score <= grid[at + 1]! || score < grid[at - side]! || score <= grid[at + side]!) continue
    peaks.push({ u: (i - reach - 1) * step, v: (j - reach - 1) * step, score })
    peaks.sort((a, b) => b.score - a.score)
    peaks.length = Math.min(peaks.length, GUESSES)
  }
  if (peaks.length === 0) return [{ u: 0, v: 0, score: 0 }]
  for (const peak of peaks) for (let s = step / 2; s > 0.4; s /= 2) {
    const { u, v } = peak
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const score = scoreOf(sectors, u + i * s, v + j * s)
      if (score > peak.score) Object.assign(peak, { u: u + i * s, v: v + j * s, score })
    }
  }
  return peaks
}

// --- Regions ---

/** Speeds are cut into three equal classes, so no region can hold a wrap inside it. */
const CLASS_EDGE = Math.round(WRAP / 6)
/** Borders reach over gaps of this many gates and beams, with less weight. */
const GAP_GATES = 8
const GAP_BEAMS = 4
/** Two gates vote only when they match within this once wraps are taken out. */
const SMOOTH = 0.7 * (WRAP / 2)
/** Votes run from -REACH to REACH wraps. */
const REACH = 3
const SLOTS = 2 * REACH + 1

interface Regions {
  count: number
  /** Region of each gate, or -1. */
  label: Int32Array
  /** What is left of each gate without the wind by height, as an angle. */
  phase: Int16Array
  /** Wraps that were added to get there. */
  own: Int16Array
  gates: Float64Array
  /** Sum of the angles of a region, in wraps. */
  sums: Float64Array
}

/** Whole wraps to add to each gate. */
function solveWraps(vel: MomentSweep, limits: Float32Array, wind: Wind): Int16Array {
  const regions = findRegions(vel, limits, wind)
  const { label, own } = regions
  const joined = joinRegions(regions, castVotes(vel, limits, regions))
  const place = placeGroups(vel, limits, regions, joined)
  const wraps = joined.shift.map((shift, r) => shift + place[joined.parent[r]!]!)
  for (let i = 0; i < label.length; i++) if (label[i]! >= 0) own[i]! += wraps[label[i]!]!
  settleSeams(vel, limits, own)
  return own
}

const classOf = (phase: number): number => (phase < -CLASS_EDGE ? -1 : phase > CLASS_EDGE ? 1 : 0)

/** Cuts each beam into runs of one class, and joins runs that touch on beams side by side. */
function findRegions(vel: MomentSweep, limits: Float32Array, wind: Wind): Regions {
  const { gateCount, raw, scale, offset } = vel
  const label = new Int32Array(raw.length).fill(-1)
  const phase = new Int16Array(raw.length)
  const own = new Int16Array(raw.length)
  const { u, v } = windPerGate(vel, wind)
  const parents: number[] = []
  const find = (x: number): number => {
    while (parents[x] !== x) x = parents[x] = parents[parents[x]!]!
    return x
  }
  for (let b = 0; b < limits.length; b++) {
    const perMs = WRAP / (2 * limits[b]!)
    const sin = Math.sin(vel.azimuthsDeg[b]! * RAD)
    const cos = Math.cos(vel.azimuthsDeg[b]! * RAD)
    const touches = b > 0 && limits[b] === limits[b - 1] && gapDeg(vel, b - 1, b) < 1.6 * vel.azWidthDeg
    let lastClass = -9
    let run = -1
    let joined = -1
    for (let g = 0, i = b * gateCount; g < gateCount; g++, i++) {
      const code = raw[i]!
      if (code < 2) {
        lastClass = -9
        continue
      }
      const whole = Math.round(((code - offset) / scale - u[g]! * sin - v[g]! * cos) * perMs)
      const angle = (whole << 16) >> 16
      phase[i] = angle
      own[i] = (angle - whole) / WRAP
      const cls = classOf(angle)
      if (cls !== lastClass) {
        run = parents.length
        parents.push(run)
        lastClass = cls
        joined = -1
      }
      label[i] = run
      if (!touches) continue
      const before = label[i - gateCount]!
      if (before < 0 || before === joined || classOf(phase[i - gateCount]!) !== cls) continue
      joined = before
      const x = find(before)
      const y = find(run)
      parents[Math.max(x, y)] = Math.min(x, y)
    }
  }

  const number = new Int32Array(parents.length)
  let count = 0
  for (let r = 0; r < parents.length; r++) number[r] = parents[r] === r ? count++ : number[find(r)]!
  const gates = new Float64Array(count)
  const sums = new Float64Array(count)
  for (let i = 0; i < label.length; i++) {
    if (label[i]! < 0) continue
    const r = (label[i] = number[label[i]!]!)
    gates[r]!++
    sums[r]! += phase[i]! / WRAP
  }
  return { count, label, phase, own, gates, sums }
}

/** The wind by height at each gate, as seen along a beam due east (u) and due north (v). */
function windPerGate(vel: MomentSweep, wind: Wind): Wind {
  const u = new Float32Array(vel.gateCount)
  const v = new Float32Array(vel.gateCount)
  const level = Math.cos(vel.elevationDeg * RAD)
  for (let g = 0; g < vel.gateCount; g++) {
    const layer = beamHeightKm(vel.firstGateKm + g * vel.gateKm, vel.elevationDeg, 0) / LAYER_KM - 0.5
    const low = Math.min(LAYERS - 2, Math.max(0, Math.floor(layer)))
    const part = Math.min(1, Math.max(0, layer - low))
    u[g] = (wind.u[low]! * (1 - part) + wind.u[low + 1]! * part) * level
    v[g] = (wind.v[low]! * (1 - part) + wind.v[low + 1]! * part) * level
  }
  return { u, v }
}

/** Every pair of gates across a border votes on the wraps between the two regions. */
function castVotes(vel: MomentSweep, limits: Float32Array, { count, label, phase }: Regions): Borders {
  const { gateCount } = vel
  const beams = limits.length
  const borders = new Borders(count * 3 + 64)
  const vote = (i: number, j: number, apart: number): void => {
    const a = label[i]!
    const b = label[j]!
    if (a === b) return
    const step = phase[i]! - phase[j]!
    const rest = (step << 16) >> 16
    const weight = (1 - Math.abs(rest) / SMOOTH) / apart
    if (weight > 0) borders.add(a, b, (step - rest) / WRAP, weight)
  }
  // A few beams come around twice, so that borders also cross the start of the circle.
  const seenOn = new Int32Array(gateCount).fill(-GAP_BEAMS * 2)
  for (let turn = 0; turn < beams + GAP_BEAMS; turn++) {
    const b = turn % beams
    let last = -GAP_GATES * 2
    for (let g = 0, i = b * gateCount; g < gateCount; g++, i++) {
      if (label[i]! < 0) continue
      if (turn < beams && g - last <= GAP_GATES) vote(i, i - g + last, g - last)
      last = g
      const before = seenOn[g]!
      seenOn[g] = turn
      if (turn - before > GAP_BEAMS || before >= beams) continue
      const near = gapDeg(vel, before, b) < (turn - before + 0.6) * vel.azWidthDeg
      if (near && before !== b && limits[before] === limits[b]) vote(i, before * gateCount + g, turn - before)
    }
  }
  return borders
}

// --- Joining ---

/** Votes that the wind by height has, per wrap of misfit and per gate along the side of a group. */
const TRUST = 1

interface Joined {
  /** The group of each region, named after one of its regions. */
  parent: Int32Array
  /** Wraps to add so that a region fits its group. */
  shift: Int32Array
}

/**
 * Joins regions into groups along their borders, strongest first. A group may join when its
 * strongest border is also the strongest of the other side, or outweighs all its others
 * together. That comes close to a strict order of strength in far fewer rounds.
 */
function joinRegions({ count, gates, sums }: Regions, borders: Borders): Joined {
  const parent = Int32Array.from({ length: count }, (_, r) => r)
  const shift = new Int32Array(count)
  for (;;) {
    const strongest = new Int32Array(count).fill(-1)
    const votes = new Float32Array(count)
    for (let e = 0; e < borders.count; e++) {
      const a = borders.a[e]!
      const b = borders.b[e]!
      weigh(borders, e, sums[a]! / gates[a]!, Math.sqrt(gates[a]!), sums[b]! / gates[b]!, Math.sqrt(gates[b]!))
      for (const r of [a, b]) {
        votes[r]! += borders.total[e]!
        if (borders.strength[e]! > (strongest[r]! < 0 ? 0 : borders.strength[strongest[r]!]!)) strongest[r] = e
      }
    }
    const moved: number[] = []
    for (let r = 0; r < count; r++) {
      const e = strongest[r]!
      if (e < 0) continue
      const isA = borders.a[e] === r
      const other = isA ? borders.b[e]! : borders.a[e]!
      if (strongest[other] === e) {
        if (gates[r]! > gates[other]! || (gates[r] === gates[other] && r < other)) continue
      } else if (borders.strength[e]! <= votes[r]! - borders.total[e]!) continue
      parent[r] = other
      shift[r] = isA ? -borders.wraps[e]! : borders.wraps[e]!
      moved.push(r)
    }
    if (moved.length === 0) return { parent, shift }

    for (let r = 0; r < count; r++) flatten(parent, shift, r)
    for (const r of moved) {
      const root = parent[r]!
      sums[root]! += sums[r]! + shift[r]! * gates[r]!
      gates[root]! += gates[r]!
    }
    borders = borders.between(parent, shift)
  }
}

/** Settles how many wraps a border asks for, and how strongly, given how far each side lies from the wind. */
function weigh(borders: Borders, e: number, meanA: number, sideA: number, meanB: number, sideB: number): void {
  let total = 0
  let most = 0
  let voted = 0
  let top = -Infinity
  let second = -Infinity
  let wraps = 0
  for (let k = -REACH; k <= REACH; k++) {
    const votes = borders.votes[e * SLOTS + k + REACH]!
    total += votes
    if (votes > most) {
      most = votes
      voted = k
    }
    const score = votes - TRUST * misfit(meanA, sideA, meanB + k, sideB)
    if (score > top) {
      second = top
      top = score
      wraps = k
    } else if (score > second) second = score
  }
  borders.total[e] = total
  borders.wraps[e] = wraps
  // When the border and the wind do not agree, a later round or the placing decides.
  borders.strength[e] = wraps === voted ? top - second : 0
}

/** How far two joined groups lie from the wind by height, at the best place for both. */
function misfit(meanA: number, sideA: number, meanB: number, sideB: number): number {
  const a = Math.round(meanA)
  const b = Math.round(meanB)
  return Math.min(
    sideA * Math.abs(meanA - a) + sideB * Math.abs(meanB - a),
    sideA * Math.abs(meanA - b) + sideB * Math.abs(meanB - b)
  )
}

/** Points r straight at its root, with the wraps between them. */
function flatten(parent: Int32Array, shift: Int32Array, r: number): void {
  let root = r
  let sum = 0
  while (parent[root] !== root) {
    sum += shift[root]!
    root = parent[root]!
  }
  while (r !== root) {
    const next = parent[r]!
    const step = shift[r]!
    parent[r] = root
    shift[r] = sum
    sum -= step
    r = next
  }
}

/** Borders between regions, found by their pair. A vote for k says that b needs k wraps more than a. */
class Borders {
  count = 0
  a: Int32Array
  b: Int32Array
  votes: Float32Array
  total: Float32Array
  strength: Float32Array
  wraps: Int8Array
  /** Border number by hash of the pair, or -1. */
  private table: Int32Array

  constructor(room: number) {
    let slots = 1024
    while (slots < room * 2) slots *= 2
    this.table = new Int32Array(slots).fill(-1)
    this.a = new Int32Array(room)
    this.b = new Int32Array(room)
    this.votes = new Float32Array(room * SLOTS)
    this.total = new Float32Array(room)
    this.strength = new Float32Array(room)
    this.wraps = new Int8Array(room)
  }

  add(a: number, b: number, k: number, weight: number): void {
    if (a > b) return this.add(b, a, -k, weight)
    if (k < -REACH || k > REACH) return
    let at = this.slot(a, b)
    if (this.table[at]! < 0) {
      if (this.count === this.a.length) {
        this.grow()
        at = this.slot(a, b)
      }
      this.a[this.count] = a
      this.b[this.count] = b
      this.table[at] = this.count++
    }
    this.votes[this.table[at]! * SLOTS + k + REACH]! += weight
  }

  /** The borders that are left between groups, with votes counted from their roots. */
  between(parent: Int32Array, shift: Int32Array): Borders {
    const next = new Borders(this.count + 64)
    for (let e = 0; e < this.count; e++) {
      const a = this.a[e]!
      const b = this.b[e]!
      if (parent[a] === parent[b]) continue
      for (let k = -REACH; k <= REACH; k++) {
        const votes = this.votes[e * SLOTS + k + REACH]!
        if (votes > 0) next.add(parent[a]!, parent[b]!, k + shift[a]! - shift[b]!, votes)
      }
    }
    return next
  }

  /** Where the pair is in the table, or the empty place for it. */
  private slot(a: number, b: number): number {
    const mask = this.table.length - 1
    let h = Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca6b)
    h = (h ^ (h >>> 15)) & mask
    for (;;) {
      const e = this.table[h]!
      if (e < 0 || (this.a[e] === a && this.b[e] === b)) return h
      h = (h + 1) & mask
    }
  }

  private grow(): void {
    const bigger = new Borders(this.a.length * 2)
    bigger.a.set(this.a)
    bigger.b.set(this.b)
    bigger.votes.set(this.votes)
    for (let e = 0; e < this.count; e++) bigger.table[bigger.slot(this.a[e]!, this.b[e]!)] = e
    const { count } = this
    Object.assign(this, bigger, { count })
  }
}

// --- Placing ---

const CELL_SECTORS = 72
const CELL_GATES = 40
/** Gates in a cell that count as full. */
const FULL_CELL = 40
/** Groups of at least this many gates are placed together, largest first. */
const TIERS = [20000, 2000, 200, 20, 1]
/**
 * A separate echo that hardly moves is most often waves on the sea or the ground, not fast
 * wind that wrapped back to near 0. It keeps its measured speed unless that is off by this
 * many wraps more than the best place.
 */
const SLOW_MS = 4
const DOUBT = 0.55

/**
 * Whole wraps to add per group. Storms and hurricanes depart from the wind by height. So the
 * largest group goes closest to that wind, and each smaller one closest to that wind plus the
 * departure of the groups already placed around it.
 */
function placeGroups(vel: MomentSweep, limits: Float32Array, regions: Regions, { parent, shift }: Joined): Int32Array {
  const { gateCount, raw, scale, offset } = vel
  const { count, label, phase, own, gates } = regions
  const rings = Math.ceil(gateCount / CELL_GATES)
  // Gates in a row, of one region and in one cell, make one entry.
  const entries: { group: number; cell: number; gates: number; off: number }[] = []
  const wrapMs = new Float32Array(count)
  const wraps = new Float64Array(count)
  const speed = new Float64Array(count)
  for (let b = 0; b < limits.length; b++) {
    const sector = Math.floor((vel.azimuthsDeg[b]! / 360) * CELL_SECTORS) % CELL_SECTORS
    for (let ring = 0; ring < rings; ring++) {
      const end = b * gateCount + Math.min(gateCount, (ring + 1) * CELL_GATES)
      let last = -1
      let entry = entries[0]!
      for (let i = b * gateCount + ring * CELL_GATES; i < end; i++) {
        const r = label[i]!
        if (r < 0) continue
        const group = parent[r]!
        if (r !== last) {
          entries.push((entry = { group, cell: sector * rings + ring, gates: 0, off: 0 }))
          wrapMs[group] = 2 * limits[b]!
          last = r
        }
        entry.gates++
        entry.off += phase[i]! / WRAP + shift[r]!
        wraps[group]! += own[i]! + shift[r]!
        speed[group]! += Math.abs((raw[i]! - offset) / scale)
      }
    }
  }

  const place = new Int32Array(count)
  const sum = new Float32Array(CELL_SECTORS * rings)
  const filled = new Float32Array(CELL_SECTORS * rings)
  const largest = gates.reduce((most, n) => Math.max(most, n), 0)
  let below = Infinity
  for (const least of [largest, ...TIERS]) {
    if (least >= below) continue
    const tier = entries.filter(({ group }) => gates[group]! >= least && gates[group]! < below)
    const departure = spread(sum, filled, rings)
    const off = new Float64Array(count)
    for (const e of tier) off[e.group]! += e.off - (e.gates * departure[e.cell]!) / wrapMs[e.group]!
    for (const { group } of tier) {
      const from = off[group]! / gates[group]!
      const best = -Math.round(from)
      const asSeen = -Math.round(wraps[group]! / gates[group]!)
      const slow = speed[group]! < SLOW_MS * gates[group]!
      place[group] = slow && Math.abs(from + asSeen) < Math.abs(from + best) + DOUBT ? asSeen : best
    }
    for (const e of tier) {
      sum[e.cell]! += (e.off + place[e.group]! * e.gates) * wrapMs[e.group]!
      filled[e.cell]! += e.gates
    }
    below = least
  }
  return place
}

/** Mean departure in m/s per cell, reaching a few cells into empty ones and fading to 0 beyond. */
function spread(sum: Float32Array, count: Float32Array, rings: number): Float32Array {
  let value: Float32Array = new Float32Array(sum.length)
  let weight: Float32Array = new Float32Array(sum.length)
  for (let c = 0; c < sum.length; c++) if (count[c]! > 0) {
    weight[c] = Math.min(1, count[c]! / FULL_CELL)
    value[c] = (sum[c]! / count[c]!) * weight[c]!
  }
  const blur = (from: Float32Array): Float32Array => {
    const to = new Float32Array(from.length)
    for (let s = 0; s < CELL_SECTORS; s++) for (let r = 0; r < rings; r++) {
      const at = (sector: number, ring: number) => from[((sector + CELL_SECTORS) % CELL_SECTORS) * rings + Math.min(rings - 1, Math.max(0, ring))]!
      to[s * rings + r] = 0.25 * at(s, r) + 0.125 * (at(s - 1, r) + at(s + 1, r) + at(s, r - 1) + at(s, r + 1)) +
        0.0625 * (at(s - 1, r - 1) + at(s - 1, r + 1) + at(s + 1, r - 1) + at(s + 1, r + 1))
    }
    return to
  }
  for (let n = 0; n < 5; n++) {
    value = blur(value)
    weight = blur(weight)
  }
  return value.map((v, c) => v / (weight[c]! + 0.005))
}

// --- Seams ---

/** Beams and gates to each side that a gate is compared with, pass by pass. */
const WINDOWS: readonly (readonly [number, number])[] = [[4, 8], [2, 3], [1, 2]]
/** Closer than about this, in km, all gates count the same. Further off they count less. */
const NEAR_GATE_KM = 0.3

/**
 * Around a tornado the wind really does jump by more than the limit, and regions can meet
 * at the wrong place. So gates beside a jump move by one wrap when that brings them closer
 * to the gates around them. Wide windows move whole patches, narrow ones keep sharp peaks.
 */
function settleSeams(vel: MomentSweep, limits: Float32Array, wraps: Int16Array): void {
  const { gateCount, raw, scale, offset } = vel
  const beams = limits.length
  // Empty gates are not a number, and that never compares as a jump.
  const speed = new Float32Array(raw.length)
  for (let i = 0; i < raw.length; i++) {
    speed[i] = raw[i]! < 2 ? NaN : (raw[i]! - offset) / scale + 2 * limits[Math.floor(i / gateCount)]! * wraps[i]!
  }
  const touching = (b: number, other: number, apart: number): boolean =>
    limits[other] === limits[b] && gapDeg(vel, other, b) < (apart + 0.6) * vel.azWidthDeg

  const beside = new Uint8Array(raw.length)
  for (const [beamsBeside, gatesBeside] of WINDOWS) {
    beside.fill(0)
    for (let b = 0; b < beams; b++) {
      const limit = limits[b]!
      const next = (b + 1) % beams
      const to = touching(b, next, 1) ? (next - b) * gateCount : 0
      const end = (b + 1) * gateCount
      for (let i = b * gateCount; i < end; i++) {
        const v = speed[i]!
        if (i + 1 < end && Math.abs(speed[i + 1]! - v) > limit) beside[i] = beside[i + 1] = 1
        if (Math.abs(speed[i + to]! - v) > limit) beside[i] = beside[i + to] = 1
      }
    }
    for (let b = 0; b < beams; b++) {
      const width = 2 * limits[b]!
      // Rows to look at: how far away in the array, and over how wide an angle.
      const rows: { by: number; angle: number }[] = []
      for (let k = -beamsBeside; k <= beamsBeside; k++) {
        const other = (b + k + beams) % beams
        if (touching(b, other, Math.abs(k))) rows.push({ by: (other - b) * gateCount, angle: gapDeg(vel, other, b) * RAD })
      }
      for (let g = 0, i = b * gateCount; g < gateCount; g++, i++) {
        if (beside[i] === 0) continue
        const km = vel.firstGateKm + g * vel.gateKm
        const first = -Math.min(g, gatesBeside)
        const last = Math.min(gateCount - 1 - g, gatesBeside)
        let stay = 0
        let up = 0
        let down = 0
        for (const { by, angle } of rows) for (let h = first; h <= last; h++) {
          const off = (speed[i]! - speed[i + by + h]!) / width
          if (off !== off || (by === 0 && h === 0)) continue
          const weight = 1 / ((angle * km) ** 2 + (h * vel.gateKm) ** 2 + NEAR_GATE_KM ** 2)
          stay += weight * Math.min(1, Math.abs(off))
          up += weight * Math.min(1, Math.abs(off + 1))
          down += weight * Math.min(1, Math.abs(off - 1))
        }
        if (Math.min(up, down) >= stay) continue
        const step = up < down ? 1 : -1
        wraps[i]! += step
        speed[i]! += step * width
      }
    }
  }
}

function gapDeg(vel: MomentSweep, a: number, b: number): number {
  const apart = Math.abs(vel.azimuthsDeg[a]! - vel.azimuthsDeg[b]!)
  return Math.min(apart, 360 - apart)
}
