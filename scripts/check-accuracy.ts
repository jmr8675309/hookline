/**
 * Checks our Level 2 decoding against the Level 3 reflectivity product (N0B)
 * that the radar's own processing made from the same sweep, and Hookline's own
 * unfolded velocity against the radar's own (N0G, NAG and N1G: the three lowest
 * angles that the public feed carries).
 *
 *   node scripts/check-accuracy.ts                 the three sites with the most precipitation now
 *   node scripts/check-accuracy.ts KMHX KTLX KLOT  these sites
 *
 * Exits with 1 if any site is below 95% agreement in reflectivity or cannot be
 * compared. The velocity numbers are only reported: the radar's own unfolding is
 * another estimate, not the truth, so a difference does not say which one is wrong.
 */
import { registerHooks } from 'node:module'
import type { RadialProduct } from '../src/core/level3/radial'
import type { MomentSweep, Volume } from '../src/core/types'

const MIN_DBZ = 10
const TOLERANCE_DB = 1
const REQUIRED_PERCENT = 95
const SAME_ANGLE_DEG = 0.3
/** The radar's own product has steps of 0.5 m/s, or of 1 m/s in its fast patterns. Two speeds this close are the same wind. */
const TOLERANCE_MS = 2
/**
 * A velocity product holds levels 2 to 255 (NWS document 2620001, the interface between the
 * RPG and class 1 users: digital velocity has 256 levels, of which 0 and 1 are flags). In
 * steps of 0.5 m/s that is -63.5 to +63 m/s. Anything faster is written as the last level.
 */
const [LOWEST_LEVEL, HIGHEST_LEVEL] = [2, 255]
/** The velocity products of the lowest angles: 0.5, 0.9 and 1.3 or 1.5 degrees. */
const VELOCITY_CODES = ['N0G', 'NAG', 'N1G']

export interface Mismatch {
  azimuthDeg: number
  rangeKm: number
  level2: number
  level3: number
}

export interface Comparison {
  /** Gates where either source is at least 10 dBZ. */
  gates: number
  /** Of those, how many have both values, within 1 dB. */
  agree: number
  /** Of those, how many have a value in one source only. Counted as disagreeing. */
  onlyLevel2: number
  onlyLevel3: number
  /** Largest difference between two values, agreeing gates included. */
  largestDb: number
  /** Disagreements where both have a value, largest difference first. */
  worst: Mismatch[]
}

export interface VelocityComparison {
  /** Gates where both have a speed, and the radar's own is not at the limit of its product. */
  gates: number
  /** Of those, how many are within 2 m/s. */
  agree: number
  /** Of those, how many are apart by one or more whole wraps (twice the speed limit of that beam), within 2 m/s. */
  wrapped: number
  /** Of those, how many are neither. */
  other: number
  /** Gates with a speed in one source only. Not counted in `gates`. */
  onlyLevel2: number
  onlyLevel3: number
  /** Gates where the radar's own product is at its lowest or highest step. The wind there may be faster than it can say, so they are not counted in `gates` either. */
  atLimit: number
  /** Gates that are not within 2 m/s, largest difference first. */
  worst: Mismatch[]
}

/** What says which sweep a product was made from: `startMs` as in `RadialProduct`. */
export type MadeFrom = Pick<RadialProduct, 'endS'> & { sweep: Pick<MomentSweep, 'startMs' | 'elevationDeg'> }

/**
 * The sweep that a product was made from, or null if it is not in this scan: of
 * reflectivity, or of raw velocity when `moment` says so. The product gives the
 * second its sweep ended, so it is the last sweep to start before that.
 */
export function sameSweep(volume: Volume, product: MadeFrom, moment: 'REF' | 'VEL' = 'REF'): MomentSweep | null {
  const refs = volume.sweeps.filter((sweep) => sweep.moment === moment)
  if (refs.length === 0) return null
  const scanMs = Math.floor(volume.startMs / 1000) * 1000 // product times are cut to the second
  const lastMs = Math.max(...refs.map((sweep) => sweep.startMs))
  if (product.sweep.startMs < scanMs || product.sweep.startMs > lastMs) return null

  const endMs = scanMs + product.endS * 1000
  const started = refs.filter((sweep) => sweep.startMs < endMs)
  const last = started.reduce<MomentSweep | null>((a, b) => (a && a.startMs > b.startMs ? a : b), null)
  return last && Math.abs(last.elevationDeg - product.sweep.elevationDeg) <= SAME_ANGLE_DEG ? last : null
}

export function compareSweeps(level2: MomentSweep, level3: MomentSweep): Comparison {
  const result: Comparison = { gates: 0, agree: 0, onlyLevel2: 0, onlyLevel3: 0, largestDb: 0, worst: [] }
  eachGate(level2, level3, (a, b, at) => {
    if ((a ?? -Infinity) < MIN_DBZ && (b ?? -Infinity) < MIN_DBZ) return
    result.gates++
    if (a === null) {
      result.onlyLevel3++
    } else if (b === null) {
      result.onlyLevel2++
    } else {
      const difference = Math.abs(a - b)
      result.largestDb = Math.max(result.largestDb, difference)
      if (difference <= TOLERANCE_DB) result.agree++
      else result.worst.push({ ...at(), level2: a, level3: b })
    }
  })
  result.worst.sort((a, b) => size(b) - size(a))
  return result
}

/**
 * Compares unfolded velocity, gate by gate: `ours` is Hookline's, made from a Level 2 sweep,
 * and `level3` is the radar's own. `nyquistMs` is the speed limit of each beam of `ours`, as
 * the Level 2 sweep gives it. Two speeds that differ by twice that limit, or by a multiple
 * of it, are the same measurement unfolded differently.
 */
export function compareVelocity(ours: MomentSweep, level3: MomentSweep, nyquistMs: ArrayLike<number> | undefined): VelocityComparison {
  const result: VelocityComparison = { gates: 0, agree: 0, wrapped: 0, other: 0, onlyLevel2: 0, onlyLevel3: 0, atLimit: 0, worst: [] }
  const [lowest, highest] = [LOWEST_LEVEL, HIGHEST_LEVEL].map((level) => (level - level3.offset) / level3.scale) as [number, number]
  eachGate(ours, level3, (a, b, at, row2) => {
    if (a === null && b === null) return
    if (a === null) return void result.onlyLevel3++
    if (b === null) return void result.onlyLevel2++
    if (b <= lowest || b >= highest) return void result.atLimit++
    result.gates++
    const difference = a - b
    if (Math.abs(difference) <= TOLERANCE_MS) return void result.agree++
    const wrap = 2 * (nyquistMs?.[row2] ?? NaN)
    const wraps = Math.round(difference / wrap)
    if (wrap > 0 && wraps !== 0 && Math.abs(difference - wraps * wrap) <= TOLERANCE_MS) result.wrapped++
    else result.other++
    result.worst.push({ ...at(), level2: a, level3: b })
  })
  result.worst.sort((a, b) => size(b) - size(a))
  return result
}

const size = (m: Mismatch) => Math.abs(m.level2 - m.level3)

/**
 * Visits every gate of two sweeps of the same tilt, lined up by range and by angle. A value is
 * null where that sweep has none. `at` gives the place, by the Level 3 sweep where it has the beam.
 */
function eachGate(
  level2: MomentSweep,
  level3: MomentSweep,
  visit: (a: number | null, b: number | null, at: () => { azimuthDeg: number; rangeKm: number }, row2: number) => void,
): void {
  const shift = Math.round((level2.firstGateKm - level3.firstGateKm) / level3.gateKm)
  const lastGate = Math.max(level2.gateCount + shift, level3.gateCount)

  /** Either row may be -1, meaning that source has no radial there. */
  const compareRadial = (row2: number, row3: number): void => {
    for (let gate = Math.min(shift, 0); gate < lastGate; gate++) {
      const at = () => ({ azimuthDeg: (row3 >= 0 ? level3.azimuthsDeg[row3] : level2.azimuthsDeg[row2])!, rangeKm: level3.firstGateKm + gate * level3.gateKm })
      visit(valueAt(level2, row2, gate - shift), valueAt(level3, row3, gate), at, row2)
    }
  }

  const unmatched = new Set(level2.azimuthsDeg.keys())
  for (const [row3, azimuth] of level3.azimuthsDeg.entries()) {
    const row2 = nearestRadial(level2, azimuth)
    unmatched.delete(row2)
    compareRadial(row2, row3)
  }
  for (const row2 of unmatched) compareRadial(row2, -1)
}

/** The same sweep turned a quarter circle: every beam gets the place of another. For a check that has to fail. */
export function turned(sweep: MomentSweep): MomentSweep {
  return { ...sweep, azimuthsDeg: sweep.azimuthsDeg.map((azimuth) => (azimuth + 90) % 360) }
}

/** Null for the below-threshold and range-folded codes, and outside the data. */
function valueAt(sweep: MomentSweep, row: number, gate: number): number | null {
  if (row < 0 || gate < 0 || gate >= sweep.gateCount) return null
  const raw = sweep.raw[row * sweep.gateCount + gate]!
  return raw < 2 ? null : (raw - sweep.offset) / sweep.scale
}

/** The radial whose centre is closest, or -1 if none is within one radial's width. */
function nearestRadial(sweep: MomentSweep, azimuthDeg: number): number {
  let best = -1
  let bestGap: number = sweep.azWidthDeg
  for (const [row, azimuth] of sweep.azimuthsDeg.entries()) {
    const gap = Math.abs(((azimuth - azimuthDeg + 540) % 360) - 180)
    if (gap < bestGap) [best, bestGap] = [row, gap]
  }
  return best
}

// --- Live check ---

const LEVEL3 = 'https://unidata-nexrad-level3.s3.amazonaws.com/'
const STATIONS = 'https://api.weather.gov/radar/stations'
/** Over a wide area, echoes this strong are precipitation, not clutter or insects. */
const PRECIPITATION_DBZ = 35
const SURVEY_AT_ONCE = 16
const SURVEY_BACK_MS = 20 * 60_000
const HOUR_MS = 3_600_000

const time = (ms: number) => new Date(ms).toISOString().slice(0, 19) + 'Z'
/** `fetch` hides the real reason in `cause`. */
const reason = (error: unknown) =>
  error instanceof Error && error.cause ? `${String(error)} (${String(error.cause)})` : String(error)
const percent = (c: Comparison) => (c.gates === 0 ? 0 : (100 * c.agree) / c.gates)
const share = (part: number, whole: number) => (whole === 0 ? 'none' : `${((100 * part) / whole).toFixed(2)}%`)

async function get(url: string): Promise<Response> {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'hookline-dev' },
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`)
  return response
}

/** Keys of one product (N0B when none is named) in the UTC hours that the two times span, oldest first. */
async function productKeys(site: string, fromMs: number, toMs: number, code = 'N0B'): Promise<string[]> {
  if (!/^[A-Z]{4}$/.test(site)) throw new Error(`Invalid radar site: ${JSON.stringify(site)}`)
  const prefix = `${site.slice(1)}_${code}_`
  const hours: string[] = []
  for (let ms = Math.floor(fromMs / HOUR_MS) * HOUR_MS; ms <= toMs; ms += HOUR_MS) {
    hours.push(new Date(ms).toISOString().slice(0, 13).replace(/[-T]/g, '_'))
  }
  const pages = await Promise.all(
    hours.map(async (hour) => (await get(`${LEVEL3}?list-type=2&prefix=${prefix}${hour}`)).text()),
  )
  const keys = pages.flatMap((xml) => Array.from(xml.matchAll(/<Key>(\w+)<\/Key>/g), (match) => match[1]!))
  return keys.filter((key) => key.startsWith(prefix)).sort()
}

async function main(wanted: string[]): Promise<boolean> {
  // The app's imports leave out ".ts", which its bundler accepts and Node does not.
  registerHooks({
    resolve(specifier, context, next) {
      const ours = specifier.startsWith('.') && !context.parentURL?.includes('/node_modules/')
      return next(ours ? `${specifier}.ts` : specifier, context)
    },
  })
  const { decodeVolume } = await import('../src/core/level2/messages')
  const { decodeDigital } = await import('../src/core/level3/digital')
  const { decodeRadialProduct } = await import('../src/core/level3/radial')
  const { dealias } = await import('../src/core/products/dealias')
  const { parseSites } = await import('../src/core/sites')
  const { buildTilts, velocitiesOf } = await import('../src/core/tilts')
  const { fetchScan, latestKey } = await import('../src/main/feeds/level2')

  const fetchProduct = async (key: string): Promise<RadialProduct> =>
    decodeRadialProduct(new Uint8Array(await (await get(LEVEL3 + key)).arrayBuffer()))

  /** Reads every radar's newest product and returns the three sites with the most precipitation. */
  async function survey(): Promise<string[]> {
    const queue = parseSites(await (await get(STATIONS)).json()).map((site) => site.id)
    const total = queue.length
    const found: { site: string; gates: number; startMs: number }[] = []
    const failed: string[] = []
    const now = Date.now()
    const worker = async (): Promise<void> => {
      for (let site = queue.pop(); site !== undefined; site = queue.pop()) {
        try {
          const key = (await productKeys(site, now - SURVEY_BACK_MS, now)).at(-1)
          if (key === undefined) continue // offline
          const { raw, scale, offset, startMs } = (await fetchProduct(key)).sweep
          const strong = PRECIPITATION_DBZ * scale + offset
          found.push({ site, gates: raw.reduce((n, code) => n + Number(code >= strong), 0), startMs })
        } catch (error) {
          failed.push(`${site}: ${reason(error)}`)
        }
      }
    }
    await Promise.all(Array.from({ length: SURVEY_AT_ONCE }, worker))
    const top = found.sort((a, b) => b.gates - a.gates).slice(0, 3)
    console.log(`Surveyed ${total} radars: ${found.length} have a recent N0B, ${failed.length} failed`)
    for (const problem of failed) console.log(`  failed: ${problem}`)
    for (const t of top) {
      console.log(`  ${t.site}: ${t.gates} gates of ${PRECIPITATION_DBZ} dBZ or more at ${time(t.startMs)}`)
    }
    return top.map((t) => t.site)
  }

  /**
   * Compares Hookline's unfolded velocity with the radar's own, for every velocity product
   * made from this scan. Only reports: see the top of this file.
   */
  async function checkVelocity(site: string, volume: Volume, lastMs: number): Promise<string[]> {
    const velocities = velocitiesOf(volume.sweeps)
    const lines: string[] = []
    const sum = { gates: 0, agree: 0, wrapped: 0, other: 0, atLimit: 0, rawAgree: 0 }
    for (const code of VELOCITY_CODES) {
      const keys = await productKeys(site, volume.startMs, lastMs, code)
      for (const key of keys) {
        const product = decodeDigital(new Uint8Array(await (await get(LEVEL3 + key)).arrayBuffer()))
        const level3 = product.sweep
        // The file gives the start of its scan, or of the repeat of a low angle, as the reflectivity product does.
        const vel = sameSweep(volume, { endS: product.endS, sweep: { startMs: product.volumeMs, elevationDeg: level3.elevationDeg } }, 'VEL')
        if (!vel) continue // made from another scan
        // As the app makes it: this sweep, with every other velocity sweep of the scan for the wind by height.
        const ours = dealias(vel, velocities.filter((s) => s !== vel))
        const c = compareVelocity(ours, level3, vel.nyquistMs)
        // Without unfolding. Where the wind is slow this agrees too, so it shows how much unfolding there was to do.
        const raw = compareVelocity(vel, level3, vel.nyquistMs)
        const limits = vel.nyquistMs ? `${Math.min(...vel.nyquistMs).toFixed(1)} to ${Math.max(...vel.nyquistMs).toFixed(1)} m/s` : 'not given'
        lines.push(
          `  ${code} ${time(product.volumeMs)}, sweep ended at ${product.endS} s = Level 2 velocity sweep ${new Date(vel.startMs).toISOString()}, ${vel.elevationDeg.toFixed(2)} deg, speed limit ${limits}`,
          `    ${c.agree} of ${c.gates} gates within ${TOLERANCE_MS} m/s (${share(c.agree, c.gates)}); off by whole wraps: ${c.wrapped} (${share(c.wrapped, c.gates)}); otherwise apart: ${c.other} (${share(c.other, c.gates)})`,
          `    left out: ${c.atLimit} where the radar's own is at the limit of its product, ${c.onlyLevel2} only in Hookline's, ${c.onlyLevel3} only in the radar's own; without unfolding ${share(raw.agree, raw.gates)} are within ${TOLERANCE_MS} m/s`,
        )
        for (const w of c.worst.slice(0, 3)) {
          lines.push(`    worst: ${w.azimuthDeg.toFixed(2)} deg, ${w.rangeKm} km: Hookline ${w.level2.toFixed(1)}, radar's own ${w.level3.toFixed(1)} m/s`)
        }
        // A check that cannot fail proves nothing, so compare a wrong sweep too: another one of this angle, else this one turned.
        const other = velocities.find((s) => s !== vel && Math.abs(s.elevationDeg - vel.elevationDeg) < SAME_ANGLE_DEG)
        const wrong = other ? compareVelocity(dealias(other, velocities.filter((s) => s !== other)), level3, other.nyquistMs) : compareVelocity(turned(ours), level3, vel.nyquistMs)
        lines.push(`    control, ${other ? `wrong sweep (${time(other.startMs)})` : 'the same sweep turned a quarter circle'}: ${share(wrong.agree, wrong.gates)}`)
        for (const name of ['gates', 'agree', 'wrapped', 'other', 'atLimit'] as const) sum[name] += c[name]
        sum.rawAgree += raw.agree
      }
    }
    if (sum.gates === 0) return ['  velocity: not compared, no velocity product was made from this scan']
    return [
      `  velocity, all of the above: ${share(sum.agree, sum.gates)} of ${sum.gates} gates within ${TOLERANCE_MS} m/s, ${share(sum.wrapped, sum.gates)} off by whole wraps, ${share(sum.other, sum.gates)} otherwise apart (without unfolding: ${share(sum.rawAgree, sum.gates)} within ${TOLERANCE_MS} m/s; ${sum.atLimit} gates left out where the radar's own product is at its limit)`,
      ...lines,
    ]
  }

  /** Compares every N0B made from the site's newest Level 2 scan. */
  async function check(site: string): Promise<{ passed: boolean; lines: string[] }> {
    const key = await latestKey(site, Date.now())
    if (key === null) throw new Error('no recent Level 2 scan')
    const volume = decodeVolume(await fetchScan(key))
    const lastMs = Math.max(...volume.sweeps.map((sweep) => sweep.startMs))
    const products = await Promise.all((await productKeys(site, volume.startMs, lastMs)).map(fetchProduct))

    const lines = [`${site}  ${key}`]
    const compared: MomentSweep[] = []
    let passed = true
    let skipped = 0
    for (const product of products) {
      const level3 = product.sweep
      const level2 = sameSweep(volume, product)
      if (!level2) {
        skipped++ // made from another scan
        continue
      }
      compared.push(level2)
      const c = compareSweeps(level2, level3)
      if (percent(c) < REQUIRED_PERCENT) passed = false
      lines.push(
        `  N0B ${time(level3.startMs)}, sweep ended at ${product.endS} s = Level 2 sweep ${new Date(level2.startMs).toISOString()}, ${level2.elevationDeg.toFixed(2)} deg`,
        `    ${c.agree} of ${c.gates} gates agree within ${TOLERANCE_DB} dB (${percent(c).toFixed(3)}%); largest difference ${c.largestDb} dB`,
        `    only in Level 2: ${c.onlyLevel2}; only in Level 3: ${c.onlyLevel3}; more than ${TOLERANCE_DB} dB apart: ${c.worst.length}`,
      )
      for (const w of c.worst.slice(0, 5)) {
        lines.push(`    worst: ${w.azimuthDeg.toFixed(2)} deg, ${w.rangeKm} km: Level 2 ${w.level2}, Level 3 ${w.level3} dBZ`)
      }
      // A check that cannot fail proves nothing, so compare a wrong sweep too.
      const wrong = volume.sweeps.find(
        (s) => s.moment === 'REF' && s !== level2 && Math.abs(s.elevationDeg - level2.elevationDeg) < SAME_ANGLE_DEG,
      )
      if (wrong) {
        lines.push(`    control, wrong sweep (${time(wrong.startMs)}): ${percent(compareSweeps(wrong, level3)).toFixed(1)}%`)
      }
    }
    if (skipped > 0) lines.push(`  ${skipped} of ${products.length} N0B products skipped: no matching Level 2 sweep in this scan`)
    if (compared.length === 0) throw new Error(`no N0B was made from ${key}`)

    const offAngle = (sweep: MomentSweep) => Math.abs(sweep.elevationDeg - compared[0]!.elevationDeg)
    const shown = buildTilts(volume)
      .flatMap((tilt) => tilt.byMoment.REF ?? [])
      .sort((a, b) => offAngle(a) - offAngle(b))[0]
    if (shown) {
      const note = compared.includes(shown) ? 'compared above' : 'NOT one that N0B was made from'
      lines.push(`  buildTilts shows the ${time(shown.startMs)} sweep (${shown.gateCount} gates), ${note}`)
    }
    lines.push(...(await checkVelocity(site, volume, lastMs).catch((error: unknown) => [`  velocity: not compared: ${reason(error)}`])))
    return { passed, lines }
  }

  const sites = wanted.length > 0 ? wanted : await survey()
  if (sites.length === 0) throw new Error('No radar to check')
  const results = await Promise.all(
    sites.map((site) =>
      check(site).catch((error: unknown) => ({ passed: false, lines: [`${site}  not compared: ${reason(error)}`] })),
    ),
  )
  for (const { passed, lines } of results) console.log(`\n${lines.join('\n')}\n  ${passed ? 'PASS' : 'FAIL'}`)
  return results.every((result) => result.passed)
}

if (import.meta.main) process.exitCode = (await main(process.argv.slice(2))) ? 0 : 1
