/**
 * Checks our Level 2 decoding against the Level 3 reflectivity product (N0B)
 * that the radar's own processing made from the same sweep.
 *
 *   node scripts/check-accuracy.ts                 the three sites with the most precipitation now
 *   node scripts/check-accuracy.ts KMHX KTLX KLOT  these sites
 *
 * Exits with 1 if any site is below 95% agreement or cannot be compared.
 */
import { registerHooks } from 'node:module'
import type { RadialProduct } from '../src/core/level3/radial'
import type { MomentSweep, Volume } from '../src/core/types'

const MIN_DBZ = 10
const TOLERANCE_DB = 1
const REQUIRED_PERCENT = 95
const SAME_ANGLE_DEG = 0.3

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

/**
 * The reflectivity sweep that a product was made from, or null if it is not in
 * this scan. The product gives the second its sweep ended, so it is the last
 * sweep to start before that.
 */
export function sameSweep(volume: Volume, product: RadialProduct): MomentSweep | null {
  const refs = volume.sweeps.filter((sweep) => sweep.moment === 'REF')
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
  const shift = Math.round((level2.firstGateKm - level3.firstGateKm) / level3.gateKm)
  const lastGate = Math.max(level2.gateCount + shift, level3.gateCount)

  /** Either row may be -1, meaning that source has no radial there. */
  const compareRadial = (row2: number, row3: number): void => {
    for (let gate = Math.min(shift, 0); gate < lastGate; gate++) {
      const a = valueAt(level2, row2, gate - shift)
      const b = valueAt(level3, row3, gate)
      if ((a ?? -Infinity) < MIN_DBZ && (b ?? -Infinity) < MIN_DBZ) continue
      result.gates++
      if (a === null) {
        result.onlyLevel3++
      } else if (b === null) {
        result.onlyLevel2++
      } else {
        const difference = Math.abs(a - b)
        result.largestDb = Math.max(result.largestDb, difference)
        if (difference <= TOLERANCE_DB) {
          result.agree++
        } else {
          const rangeKm = level3.firstGateKm + gate * level3.gateKm
          result.worst.push({ azimuthDeg: level3.azimuthsDeg[row3]!, rangeKm, level2: a, level3: b })
        }
      }
    }
  }

  const unmatched = new Set(level2.azimuthsDeg.keys())
  for (const [row3, azimuth] of level3.azimuthsDeg.entries()) {
    const row2 = nearestRadial(level2, azimuth)
    unmatched.delete(row2)
    compareRadial(row2, row3)
  }
  for (const row2 of unmatched) compareRadial(row2, -1)

  const size = (m: Mismatch) => Math.abs(m.level2 - m.level3)
  result.worst.sort((a, b) => size(b) - size(a))
  return result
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

async function get(url: string): Promise<Response> {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'hookline-dev' },
    redirect: 'error',
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`)
  return response
}

/** N0B keys in the UTC hours that the two times span, oldest first. */
async function productKeys(site: string, fromMs: number, toMs: number): Promise<string[]> {
  if (!/^[A-Z]{4}$/.test(site)) throw new Error(`Invalid radar site: ${JSON.stringify(site)}`)
  const prefix = `${site.slice(1)}_N0B_`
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
  const { decodeRadialProduct } = await import('../src/core/level3/radial')
  const { parseSites } = await import('../src/core/sites')
  const { buildTilts } = await import('../src/core/tilts')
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
