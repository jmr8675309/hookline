import { describe, expect, it } from 'vitest'
import { groundRangeKm } from '../src/core/geometry'
import { azimuthalShear, composite, stormRelative } from '../src/core/products/derive'
import type { MomentSweep, SweepProduct } from '../src/core/types'

/** `value` gives the physical value, a state code as { code }, or null for nothing. */
type Cell = number | { code: number } | null
interface Shape { beams?: number; width?: 0.5 | 1; gates: number; firstGateKm?: number; gateKm?: number; elevationDeg?: number; scale?: number; offset?: number; startMs?: number; startAz?: number }
function sweep(moment: SweepProduct, shape: Shape, value: (azDeg: number, km: number, row: number, gate: number) => Cell): MomentSweep {
  const { width = 0.5, gates, firstGateKm = 2.125, gateKm = 0.25, elevationDeg = 0.5, startMs = 0, startAz = 0 } = shape
  const beams = shape.beams ?? 360 / width
  const scale = shape.scale ?? 2
  const offset = shape.offset ?? (moment === 'REF' ? 66 : 129)
  const azimuthsDeg = Float32Array.from({ length: beams }, (_, i) => (startAz + (i + 0.5) * width) % 360)
  const raw = new Uint16Array(beams * gates)
  for (let row = 0; row < beams; row++) {
    for (let gate = 0; gate < gates; gate++) {
      const v = value(azimuthsDeg[row]!, firstGateKm + gate * gateKm, row, gate)
      raw[row * gates + gate] = v === null ? 0 : typeof v === 'number' ? Math.round(v * scale + offset) : v.code
    }
  }
  return { moment, elevationDeg, startMs, azimuthsDeg, azWidthDeg: width, gateCount: gates, firstGateKm, gateKm, scale, offset, raw }
}
const code = (s: MomentSweep, row: number, gate: number) => s.raw[row * s.gateCount + gate]!
const value = (s: MomentSweep, row: number, gate: number) => (code(s, row, gate) - s.offset) / s.scale
const rowAt = (s: MomentSweep, az: number) => s.azimuthsDeg.findIndex((a) => Math.abs(a - az) <= s.azWidthDeg / 2)

describe('stormRelative', () => {
  const calm = sweep('CLEAN', { gates: 2, width: 1 }, () => 0)

  it('adds the storm speed where the beam looks at oncoming storms', () => {
    const s = stormRelative(calm, { fromDeg: 230.5, ms: 20 })
    expect(s.moment).toBe('SRV')
    // Storms from the southwest approach there, so still air recedes from them.
    expect(value(s, rowAt(s, 230.5), 0)).toBeCloseTo(20, 1)
    expect(value(s, rowAt(s, 50.5), 0)).toBeCloseTo(-20, 1)
    expect(Math.abs(value(s, rowAt(s, 140.5), 0))).toBeLessThan(0.06)
    expect(value(s, rowAt(s, 290.5), 0)).toBeCloseTo(10, 1)
  })

  it('is within 0.05 m/s of the exact sum, and keeps extreme speeds', () => {
    const fast = sweep('CLEAN', { gates: 4, width: 1, scale: 2, offset: 300 }, (_az, _km, _row, gate) => [-149, 149, 0.5, -31.5][gate]!)
    const s = stormRelative(fast, { fromDeg: 77, ms: 41.3 })
    for (let row = 0; row < 360; row++) {
      const shift = 41.3 * Math.cos((0.5 * Math.PI) / 180) * Math.cos(((row + 0.5 - 77) * Math.PI) / 180)
      for (let gate = 0; gate < 4; gate++) expect(Math.abs(value(s, row, gate) - value(fast, row, gate) - shift)).toBeLessThan(0.0501)
    }
  })

  it('leaves states alone, and the input too', () => {
    const states = sweep('CLEAN', { gates: 2, width: 1 }, (_az, _km, _row, gate) => ({ code: gate }))
    const s = stormRelative({ ...states, nyquistMs: new Float32Array(360) }, { fromDeg: 0, ms: 30 })
    expect([code(s, 0, 0), code(s, 0, 1)]).toEqual([0, 1])
    expect(s).not.toHaveProperty('nyquistMs')
    expect(code(states, 5, 1)).toBe(1)
    expect(states.moment).toBe('CLEAN')
  })
})

describe('composite', () => {
  const SITE_KM = 0.4
  /** Ground distance and strength of every filled cell in one row. */
  const echoes = (c: MomentSweep, row: number) => Array.from({ length: c.gateCount }, (_, i) => i).filter((i) => code(c, row, i) > 0)
    .map((i) => ({ km: groundRangeKm(c.firstGateKm + i * c.gateKm, 0, SITE_KM), dbz: value(c, row, i) }))

  it('draws an echo over the ground where it was, at every distance and angle', () => {
    for (const [elevationDeg, slantKm] of [[0.5, 100], [0.5, 200], [0.5, 400], [0.5, 455], [4, 150], [19.5, 40]] as const) {
      const ref = sweep('REF', { gates: 1832, width: 1, elevationDeg }, (_az, km) => (Math.abs(km - slantKm) < 0.3 ? 40 : null))
      const found = echoes(composite([ref], SITE_KM), 100)
      const truth = groundRangeKm(slantKm, elevationDeg, SITE_KM)
      expect(found.length).toBeGreaterThanOrEqual(2)
      const middle = found.reduce((sum, e) => sum + e.km, 0) / found.length
      expect(Math.abs(middle - truth), `${slantKm} km at ${elevationDeg}`).toBeLessThan(0.2)
    }
  })

  it('reaches 460 km over the ground on half degree beams', () => {
    const c = composite([sweep('REF', { gates: 10 }, () => 20)], SITE_KM)
    expect(c).toMatchObject({ moment: 'CREF', elevationDeg: 0, azWidthDeg: 0.5, gateKm: 0.25 })
    expect(c.azimuthsDeg).toHaveLength(720)
    const end = groundRangeKm(c.gateCount * 0.25, 0, SITE_KM)
    expect(end).toBeGreaterThanOrEqual(460)
    expect(end).toBeLessThan(460.5)
  })

  it('takes the strongest tilt and the time of the newest', () => {
    const low = sweep('REF', { gates: 200, startMs: 5000 }, (az) => (az < 90 ? 45 : az < 180 ? 20 : null))
    const high = sweep('REF', { gates: 200, startMs: 9000, elevationDeg: 3, width: 1 }, (az) => (az < 180 ? 30 : az < 270 ? 10 : null))
    for (const order of [[low, high], [high, low]]) {
      const c = composite(order, SITE_KM)
      expect([45.25, 135.25, 225.25, 315.25].map((az) => (code(c, rowAt(c, az), 100) ? value(c, rowAt(c, az), 100) : null))).toEqual([45, 30, 10, null])
      expect(c.startMs).toBe(9000)
    }
  })

  it('does not count range folding as echo', () => {
    const c = composite([sweep('REF', { gates: 100 }, () => ({ code: 1 }))], SITE_KM)
    expect(c.raw.every((x) => x === 0)).toBe(true)
  })

  it('joins sweeps with other scales', () => {
    const plain = sweep('REF', { gates: 100 }, () => 20)
    const other = sweep('REF', { gates: 100, elevationDeg: 1, scale: 10, offset: 400 }, () => 33.5)
    expect(value(composite([plain, other], SITE_KM), 5, 50)).toBe(33.5)
  })

  it('misses no gate of an airport radar, whose gates are shorter than a cell', () => {
    for (const at of [200, 201, 202, 203, 204]) {
      const ref = sweep('REF', { gates: 600, width: 1, gateKm: 0.15, firstGateKm: 0.5 }, (_az, _km, _row, gate) => (gate === at ? 50 : 35))
      expect(Math.max(...echoes(composite([ref], SITE_KM), 9).map((e) => e.dbz))).toBe(50)
    }
  })

  it('leaves out a lone gate but keeps a core one gate wide inside weaker rain', () => {
    const lone = sweep('REF', { gates: 200 }, (_az, _km, row, gate) => (row === 50 && gate === 100 ? 60 : null))
    expect(composite([lone], SITE_KM).raw.every((x) => x === 0)).toBe(true)
    const spike = sweep('REF', { gates: 200 }, (_az, _km, row, gate) => (row === 50 && gate === 100 ? 60 : 10))
    expect(Math.max(...echoes(composite([spike], SITE_KM), 50).map((e) => e.dbz))).toBe(10)
    const core = sweep('REF', { gates: 200 }, (_az, _km, row, gate) => (row === 50 && gate === 100 ? 60 : 42))
    expect(Math.max(...echoes(composite([core], SITE_KM), 50).map((e) => e.dbz))).toBe(60)
  })

  it('stays empty where no beam was recorded', () => {
    const c = composite([sweep('REF', { gates: 100, beams: 360 }, () => 30)], SITE_KM)
    expect(code(c, rowAt(c, 90.25), 50)).toBeGreaterThan(0)
    expect(code(c, rowAt(c, 270.25), 50)).toBe(0)
  })

  it('refuses an empty list', () => {
    expect(() => composite([], SITE_KM)).toThrow(/at least one/)
  })
})

describe('azimuthalShear', () => {
  const near = (az: number, center: number) => ((az - center + 540) % 360) - 180
  /** Speed that grows by `perKs` m/s per km clockwise from `center`. */
  const slope = (perKs: number, center: number, reach = 20) => (az: number, km: number) =>
    Math.abs(near(az, center)) > reach ? null : (perKs * near(az, center) * Math.PI * km) / 180
  const fine = { gates: 240, scale: 10, offset: 2000 }

  it('measures a steady change, positive when it turns counterclockwise', () => {
    // North of the radar, more outbound to the east: counterclockwise.
    for (const [perKs, width] of [[5, 0.5], [-5, 0.5], [5, 1]] as const) {
      const s = azimuthalShear(sweep('CLEAN', { ...fine, width }, slope(perKs, 0)))
      expect(s).toMatchObject({ moment: 'SHEAR' })
      for (const gate of [40, 100, 230]) expect(value(s, rowAt(s, 0.25), gate)).toBeCloseTo(perKs, 0)
    }
  })

  it('works across north and wherever the sweep began', () => {
    const s = azimuthalShear(sweep('CLEAN', { ...fine, startAz: 200 }, slope(6, 359.75)))
    for (const az of [359.25, 359.75, 0.25, 0.75]) expect(value(s, rowAt(s, az), 100)).toBeCloseTo(6, 0)
  })

  it('does not mistake a change along the beam for turning', () => {
    const s = azimuthalShear(sweep('CLEAN', fine, (_az, km, row, gate) => ((row * 7 + gate * 3) % 11 === 0 ? null : 5 * (km - 32))))
    const filled = s.raw.filter((c) => c > 1)
    expect(filled.length).toBeGreaterThan(100_000)
    // One step is the rounding of the speeds themselves.
    expect(filled.every((c) => Math.abs(c - s.offset) <= 1)).toBe(true)
  })

  it('peaks in the middle of a vortex', () => {
    const [cx, cy, core, top] = [0, 40, 1, 35]
    const s = azimuthalShear(sweep('CLEAN', fine, (az, km) => {
      const [x, y] = [km * Math.sin((az * Math.PI) / 180), km * Math.cos((az * Math.PI) / 180)]
      const d = Math.hypot(x - cx, y - cy)
      if (d > 15) return null
      const v = d < core ? (top * d) / core : (top * core) / d
      return d === 0 ? 0 : (v * (-(y - cy) * x + (x - cx) * y)) / d / km
    }))
    let best = 0
    s.raw.forEach((c, i) => { if (c > s.raw[best]!) best = i })
    const az = near(s.azimuthsDeg[Math.floor(best / s.gateCount)]!, 0)
    const km = s.firstGateKm + (best % s.gateCount) * s.gateKm
    expect(Math.abs((az * Math.PI * 40) / 180)).toBeLessThan(0.4)
    expect(Math.abs(km - 40)).toBeLessThan(0.4)
    expect((s.raw[best]! - s.offset) / s.scale).toBeGreaterThan(20)
  })

  it('stays empty at gaps, edges, folded gates and close to the radar', () => {
    const s = azimuthalShear(sweep('CLEAN', fine, (az, km, _row, gate) => (gate === 150 ? { code: 1 } : slope(5, 90, 10)(az, km))))
    expect(code(s, rowAt(s, 90.25), 150)).toBe(0)
    expect(code(s, rowAt(s, 90.25), 0)).toBe(0)
    expect(code(s, rowAt(s, 80.25), 100)).toBe(0)
    expect(code(s, rowAt(s, 200.25), 100)).toBe(0)
  })

  it('does not reach across missing beams', () => {
    const s = azimuthalShear(sweep('CLEAN', { ...fine, beams: 700 }, () => 10))
    expect(code(s, 0, 200)).toBe(0)
    expect(code(s, 699, 200)).toBe(0)
    expect(value(s, 350, 200)).toBe(0)
  })

  it('keeps only gates inside storms when it gets the reflectivity', () => {
    const clean = sweep('CLEAN', fine, () => 10)
    // Whole degree beams and shorter gates, as sweeps of one tilt can differ.
    const echo = sweep('REF', { gates: 300, width: 1, gateKm: 0.2 }, (az, km) => (az > 180 ? null : km < 30 ? 45 : km < 40 ? { code: 1 } : 12))
    const s = azimuthalShear(clean, echo)
    const at = (az: number, km: number) => code(s, rowAt(s, az), Math.round((km - s.firstGateKm) / s.gateKm))
    expect(at(90.25, 20)).toBe(s.offset)
    expect([at(90.25, 35), at(90.25, 50), at(270.25, 20)]).toEqual([0, 0, 0])
  })

  it('leaves most of pure noise empty', () => {
    let seed = 1
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    const s = azimuthalShear(sweep('CLEAN', fine, () => 52 * random() - 26))
    const from = 40
    let filled = 0
    for (let row = 0; row < 720; row++) for (let gate = from; gate < 239; gate++) if (code(s, row, gate) > 1) filled++
    expect(filled / (720 * (239 - from))).toBeLessThan(0.1)
  })

  it('never returns a value beyond its scale', () => {
    const s = azimuthalShear(sweep('CLEAN', fine, (az) => (near(az, 90) > 0 ? 150 : -150)))
    expect(s.raw.reduce((a, b) => Math.max(a, b), 0)).toBeLessThanOrEqual(2002)
  })
})
