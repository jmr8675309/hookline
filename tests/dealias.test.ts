import { describe, expect, it } from 'vitest'
import { beamHeightKm } from '../src/core/geometry'
import { dealias } from '../src/core/products/dealias'
import type { MomentSweep } from '../src/core/types'

const BEAMS = 360
const GATES = 400
const SCALE = 2
const OFFSET = 129
type Wind = (azDeg: number, km: number) => number | 'folded' | 'empty'

/** A sweep as a radar with this limit would see it: 1 degree beams, 0.25 km gates. */
function scan(wind: Wind, limitMs: number | ((beam: number) => number), more: Partial<MomentSweep> = {}): MomentSweep {
  const beams = more.azimuthsDeg?.length ?? BEAMS
  const azimuthsDeg = more.azimuthsDeg ?? Float32Array.from({ length: beams }, (_, i) => (i + 200.5) % 360)
  const nyquistMs = Float32Array.from({ length: beams }, (_, i) => (typeof limitMs === 'number' ? limitMs : limitMs(i)))
  const raw = new Uint16Array(beams * GATES)
  for (let b = 0; b < beams; b++) for (let g = 0; g < GATES; g++) {
    const v = wind(azimuthsDeg[b]!, 2 + g * 0.25)
    const width = 2 * nyquistMs[b]!
    raw[b * GATES + g] = v === 'empty' ? 0 : v === 'folded' ? 1 : Math.round((v - width * Math.round(v / width)) * SCALE + OFFSET)
  }
  return {
    moment: 'VEL', elevationDeg: 0.5, startMs: 1000, azWidthDeg: 1, gateCount: GATES,
    firstGateKm: 2, gateKm: 0.25, scale: SCALE, offset: OFFSET, ...more, azimuthsDeg, nyquistMs, raw,
  }
}

const along = (speed: number, fromDeg: number, azDeg: number): number => -speed * Math.cos(((azDeg - fromDeg) * Math.PI) / 180)

/** Share of the gates with a true speed where the result is off by more than 1 m/s. */
function wrongShare(out: MomentSweep, wind: Wind): number {
  let wrong = 0
  let all = 0
  out.azimuthsDeg.forEach((az, b) => {
    for (let g = 0; g < GATES; g++) {
      const truth = wind(az, 2 + g * 0.25)
      if (typeof truth === 'string') continue
      all++
      const raw = out.raw[b * GATES + g]!
      if (raw < 2 || Math.abs((raw - out.offset) / out.scale - truth) > 1) wrong++
    }
  })
  return wrong / all
}

/** Repeatable noise from -1 to 1. */
function noise(): () => number {
  let state = 12345
  return () => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff
    return (state / 0x7fffffff) * 2 - 1
  }
}

describe('dealias', () => {
  it('returns the same speeds when the limit is not known', () => {
    const vel = scan((az) => along(20, 180, az), 26)
    delete vel.nyquistMs
    const out = dealias(vel)
    expect(out.moment).toBe('CLEAN')
    for (const i of [0, 50_000, 143_999]) expect((out.raw[i]! - out.offset) / out.scale).toBe((vel.raw[i]! - vel.offset) / vel.scale)
  })

  it('unwraps wind that passes a low limit several times, and turns with height', () => {
    const wind: Wind = (az, km) => along(5 + km * 0.35, 170 + km * 0.8, az)
    expect(wrongShare(dealias(scan(wind, 11.5)), wind)).toBe(0)
  })

  it('keeps empty and folded gates, the shape, and the input', () => {
    const wind: Wind = (az, km) => (km > 60 ? 'empty' : km > 50 ? 'folded' : along(30, 250, az))
    const vel = scan(wind, 12)
    const before = vel.raw.slice()
    const out = dealias(vel)
    expect(vel.raw).toEqual(before)
    expect(out).toMatchObject({ moment: 'CLEAN', elevationDeg: 0.5, startMs: 1000, gateCount: GATES, firstGateKm: 2, gateKm: 0.25, azWidthDeg: 1 })
    expect(out.azimuthsDeg).toEqual(vel.azimuthsDeg)
    expect(out.raw.every((code, i) => (before[i]! < 2 ? code === before[i] : code > 1))).toBe(true)
    expect(wrongShare(out, wind)).toBe(0)
    // Codes must have room for 120 m/s either way.
    expect((2 - out.offset) / out.scale).toBeLessThanOrEqual(-120)
    expect((65535 - out.offset) / out.scale).toBeGreaterThanOrEqual(120)
  })

  it('handles a limit that differs between beams', () => {
    const wind: Wind = (az, km) => along(10 + km * 0.25, 220, az)
    expect(wrongShare(dealias(scan(wind, (b) => (b < 100 ? 11.5 : b < 200 ? 14 : 23))), wind)).toBe(0)
  })

  it('places separate echoes with the wind of the others at the same height', () => {
    const wind: Wind = (az, km) => {
      const patch = Math.floor(az / 30) % 2 === 0 && Math.floor(km / 12) % 2 === 0
      return patch ? along(28, 230, az) : 'empty'
    }
    expect(wrongShare(dealias(scan(wind, 12)), wind)).toBe(0)
  })

  it('takes the wind from other tilts when this one shows a single small echo', () => {
    const speed = (km: number, elev: number) => 10 + 9 * beamHeightKm(km, elev, 0)
    const wind: Wind = (az, km) => (az > 225 && az < 235 && km > 80 && km < 90 ? along(speed(km, 0.5), 230, az) : 'empty')
    const above: Wind = (az, km) => (km < 60 ? along(speed(km, 2.4), 230, az) : 'empty')
    const others = [scan(above, 24, { elevationDeg: 2.4 })]
    expect(wrongShare(dealias(scan(wind, 12), others), wind)).toBe(0)
  })

  it('keeps a tornado couplet at full strength', () => {
    // 62 m/s each way between beams 1 degree apart, fading over 3 km.
    const wind: Wind = (az, km) => {
      const x = ((az - 230) * Math.PI * km) / 180
      const r = Math.hypot(x, km - 40)
      return along(15, 220, az) + (r < 6 ? (62 * x * Math.exp(-r / 1.6)) / 0.8 : 0)
    }
    const out = dealias(scan(wind, 28))
    expect(wrongShare(out, wind)).toBeLessThan(0.0002)
    const near = [...out.azimuthsDeg.keys()].filter((b) => Math.abs(out.azimuthsDeg[b]! - 230) < 6)
    const speeds = near.flatMap((b) => Array.from({ length: 40 }, (_, g) => (out.raw[b * GATES + 132 + g]! - out.offset) / out.scale))
    const truths = near.flatMap((b) => Array.from({ length: 40 }, (_, g) => wind(out.azimuthsDeg[b]!, 2 + (132 + g) * 0.25) as number))
    expect(Math.max(...speeds) - Math.min(...speeds)).toBeGreaterThan(0.98 * (Math.max(...truths) - Math.min(...truths)))
  })

  it('does not let noise drag errors along the beams behind it', () => {
    const random = noise()
    const truth: Wind = (az, km) => (km > 30 && km < 40 ? 'empty' : along(25, 200, az))
    const seen: Wind = (az, km) => (truth(az, km) === 'empty' ? 60 * random() : along(25, 200, az) + 0.4 * random())
    expect(wrongShare(dealias(scan(seen, 12)), truth)).toBe(0)
  })

  it('keeps a small tornado inside fast wind of one sign', () => {
    // 22 m/s toward the radar all around. Across 4 km the core goes from 50 toward to 6 away.
    const wind: Wind = (az, km) => {
      const x = ((az - 230) * Math.PI * km) / 180
      const r = Math.hypot(x, km - 60)
      return -22 + (r < 7 ? (45 * x * Math.exp(-r / 2)) / 1.2 : 0)
    }
    expect(wrongShare(dealias(scan(wind, 25)), wind)).toBeLessThan(0.0002)
  })

  it('copes with a part circle, a missing slice, one beam and no echo', () => {
    const wind: Wind = (az) => along(30, 10, az)
    const slice = Float32Array.from({ length: 200 }, (_, i) => (i < 100 ? 300.5 + i : 340.5 + i) % 360)
    expect(wrongShare(dealias(scan(wind, 16, { azimuthsDeg: slice })), wind)).toBe(0)
    expect(dealias(scan(() => 5, 16, { azimuthsDeg: new Float32Array([12]) })).raw).toHaveLength(GATES)
    expect(dealias(scan(() => 'empty', 16)).raw.every((code) => code === 0)).toBe(true)
  })
})
