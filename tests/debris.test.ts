import { describe, expect, it } from 'vitest'
import { findDebris, gradePatch, measurePatches, type DebrisInput, type DebrisPatch } from '../src/core/products/debris'
import type { MomentSweep, SweepProduct } from '../src/core/types'

const RAD = Math.PI / 180

/** Fills a sweep from a function of place. x is km east and y is km north. NaN leaves a gate empty. */
function paint(moment: SweepProduct, value: (x: number, y: number) => number, shape: Partial<MomentSweep> = {}): MomentSweep {
  const coded: Partial<Record<SweepProduct, [number, number]>> = { REF: [2, 66], RHO: [300, -60.5], ZDR: [32, 418], CLEAN: [100, 30002] }
  const [scale, offset] = coded[moment]!
  const base: MomentSweep = {
    moment, elevationDeg: 0.5, startMs: 5, azWidthDeg: 0.5, gateCount: 160, firstGateKm: 2.125, gateKm: 0.25, scale, offset,
    azimuthsDeg: new Float32Array(), raw: new Uint16Array(), ...shape,
  }
  const beams = 360 / base.azWidthDeg
  // Real sweeps start anywhere.
  const azimuthsDeg = shape.azimuthsDeg ?? Float32Array.from({ length: beams }, (_, i) => (i * base.azWidthDeg + 200.25) % 360)
  const raw = new Uint16Array(beams * base.gateCount)
  azimuthsDeg.forEach((az, b) => {
    for (let g = 0; g < base.gateCount; g++) {
      const km = base.firstGateKm + g * base.gateKm
      const v = value(km * Math.sin(az * RAD), km * Math.cos(az * RAD))
      if (!Number.isNaN(v)) raw[b * base.gateCount + g] = Math.round(v * scale + offset)
    }
  })
  return { ...base, azimuthsDeg, raw }
}

interface Scene {
  at?: [x: number, y: number]
  radiusKm?: number
  dbz?: number
  rho?: number
  zdr?: number
  rainRho?: (x: number, y: number) => number
  rainDbz?: number
  /** Wind along the beam near the patch. `side` is km to the right of its middle as seen from the radar. */
  wind?: (side: number, away: number) => number
}

const couplet = (side: number, away: number) => (away < 2.5 ? 28 * Math.sign(side) * Math.min(1, Math.abs(side)) : 0)

/** Rain everywhere, a debris ball 30 km away, and a couplet through its middle. */
function scene({ at = [-30, 0], radiusKm = 1.3, dbz = 58, rho = 0.55, zdr = 0, rainRho = () => 0.98, rainDbz = 42, wind = couplet }: Scene = {}): DebrisInput {
  const range = Math.hypot(...at)
  const away = (x: number, y: number) => Math.hypot(x - at[0], y - at[1])
  const side = (x: number, y: number) => (x * at[1] - y * at[0]) / range
  const inside = (x: number, y: number) => away(x, y) <= radiusKm
  return {
    ref: paint('REF', (x, y) => (inside(x, y) ? dbz : rainDbz)),
    rho: paint('RHO', (x, y) => (inside(x, y) ? rho : rainRho(x, y))),
    zdr: paint('ZDR', (x, y) => (inside(x, y) ? zdr : 2)),
    clean: paint('CLEAN', (x, y) => wind(side(x, y), away(x, y))),
  }
}

const levels = (input: DebrisInput) => findDebris(input, 0.3).spots.map((s) => s.level)
const flagged = (s: MomentSweep) => s.raw.reduce((n, code) => n + (code > 0 ? 1 : 0), 0)

describe('findDebris', () => {
  it('finds a debris ball inside a couplet and marks its gates', () => {
    const input = scene()
    const { sweep, spots } = findDebris(input, 0.3)
    expect(spots).toHaveLength(1)
    const [spot] = spots
    expect(spot).toMatchObject({ level: 2, maxDbz: 58 })
    expect(spot!.minRho).toBeCloseTo(0.55, 2)
    expect(spot!.km).toBeCloseTo(30, 0)
    expect(Math.abs(spot!.azDeg - 270)).toBeLessThan(1)
    expect(sweep).toMatchObject({ moment: 'DEBRIS', scale: 1, offset: 1, gateCount: 160, startMs: 5 })
    expect(sweep.azimuthsDeg).toBe(input.rho.azimuthsDeg)
    expect(new Set(sweep.raw)).toEqual(new Set([0, 3]))
    expect(flagged(sweep)).toBe(spot!.gates)
    const west = input.rho.azimuthsDeg.indexOf(270.25)
    expect(sweep.raw[west * 160 + Math.round((30 - 2.125) / 0.25)]).toBe(3)
  })

  it('finds one that lies across north', () => {
    const { spots } = findDebris(scene({ at: [0, 30] }), 0.3)
    expect(spots.map((s) => s.level)).toEqual([2])
    expect(Math.min(spots[0]!.azDeg, 360 - spots[0]!.azDeg)).toBeLessThan(1)
  })

  it('matches sweeps with other beams, gates and ranges by place', () => {
    const input = scene()
    const { ref, zdr } = input
    // Take every second beam, and velocity gates twice as long.
    const half = (s: MomentSweep): MomentSweep => ({
      ...s, azWidthDeg: 1, azimuthsDeg: s.azimuthsDeg.filter((_, i) => i % 2 === 0), raw: s.raw.filter((_, i) => Math.floor(i / s.gateCount) % 2 === 0),
    })
    const clean = paint('CLEAN', (x, y) => couplet(y, Math.hypot(x + 30, y)), { azWidthDeg: 1, gateCount: 100, firstGateKm: 2.25, gateKm: 0.5 })
    expect(levels({ rho: input.rho, ref: half(ref), zdr: half(zdr!), clean })).toEqual([2])
  })

  it('takes two patches beside one couplet for one tornado', () => {
    const input = scene()
    const { rho } = input
    // A line of rain gates through the middle of the ball.
    const g = Math.round((30 - 2.125) / 0.25)
    for (let b = 0; b < rho.azimuthsDeg.length; b++) rho.raw[b * rho.gateCount + g] = 233
    const { spots, sweep } = findDebris(input, 0.3)
    expect(spots).toHaveLength(1)
    expect(flagged(sweep)).toBe(spots[0]!.gates)
  })

  it('takes a higher CC beside a violent couplet', () => {
    const violent = (side: number, away: number) => couplet(side, away) * 1.5
    expect(levels(scene({ rho: 0.76, wind: violent }))).toEqual([2])
    expect(levels(scene({ rho: 0.82, wind: violent }))).toEqual([])
  })

  it('gives a weak case level 1', () => {
    expect(levels(scene({ rho: 0.76 }))).toEqual([1])
    expect(levels(scene({ zdr: 1.6 }))).toEqual([1])
    expect(levels({ ...scene(), zdr: null })).toEqual([1])
    // A long wind shift line instead of a couplet.
    expect(levels(scene({ wind: (side) => 20 * Math.sign(side) }))).toEqual([1])
    // Turning the other way is real but rare.
    expect(levels(scene({ wind: (side, away) => -couplet(side, away) }))).toEqual([1])
  })
})

/** Broken into pieces, so that no single piece is too large. */
const meltingRing = () => scene({
  rainRho: (x, y) => (Math.abs(Math.hypot(x, y) - 30) < 1.4 && Math.floor(Math.atan2(x, y) * 20) % 4 !== 0 ? 0.75 : 0.98),
})
/** Low CC on a few beams, all the way out, with rain gates that cut it in two. */
const streak = () => scene({ rainRho: (x, y) => (x < -31.8 && Math.abs(y / x) < 0.05 ? 0.7 : 0.98) })
/** Hail from 28 to 30 km west, then an echo that fades with distance. */
function hailSpike(): DebrisInput {
  const west = (x: number, y: number) => Math.abs(y / x) < 0.05 && x < 0
  return {
    ...scene(),
    ref: paint('REF', (x, y) => (!west(x, y) || x >= -28 ? 42 : x > -30 ? 70 : Math.max(20, 60 + (x + 30) * 6))),
    rho: paint('RHO', (x, y) => (west(x, y) && x <= -30 ? 0.6 : 0.98)),
    zdr: null,
  }
}

const nearest = (input: DebrisInput): DebrisPatch =>
  measurePatches(input, 0.3).sort((a, b) => Math.hypot(a.km - 30, a.azDeg - 270) - Math.hypot(b.km - 30, b.azDeg - 270))[0]!

describe('measurePatches', () => {
  it('measures the patch and the couplet', () => {
    const patch = nearest(scene())
    expect(patch.midRho).toBeCloseTo(0.55, 2)
    expect(patch).toMatchObject({ midDbz: 58, midZdr: 0, dbzInFront: 42, lowBehind: 0, lowInRing: 0 })
    expect(Math.abs(patch.areaKm2 - Math.PI * 1.3 ** 2)).toBeLessThan(0.6)
    expect(Math.abs(patch.wideKm - 2.6)).toBeLessThan(0.4)
    expect(patch.rainAround).toBeGreaterThan(0.8)
    const { couplet } = patch.wind!
    expect(couplet.difference).toBeGreaterThan(25)
    expect(couplet.difference).toBeLessThan(56)
    expect(Math.abs(couplet.weakerSide - couplet.difference / 2)).toBeLessThan(2)
    expect(Math.abs(couplet.farShare)).toBeLessThan(0.1)
  })

  it('sees what surrounds a false one', () => {
    expect(nearest(meltingRing()).lowInRing).toBeGreaterThan(0.5)
    expect(nearest(streak()).lowBehind).toBeGreaterThan(0.65)
    expect(nearest(hailSpike()).dbzInFront).toBe(70)
    expect(nearest(scene({ rainDbz: 12 })).rainAround).toBe(0)
  })
})

describe('gradePatch', () => {
  const good = nearest(scene({ at: [-30, 0] }))
  const wind = (couplet: Partial<NonNullable<DebrisPatch['wind']>['couplet']>) => ({ wind: { ...good.wind!, couplet: { ...good.wind!.couplet, ...couplet } } })
  it('is sure of a plain case', () => expect(gradePatch(good)).toBe(2))
  it.each<[string, Partial<DebrisPatch>]>([
    ['CC of melting snow', { midRho: 0.79 }],
    ['weak echo', { midDbz: 39 }],
    ['no strong echo anywhere', { maxDbz: 49 }],
    ['very negative ZDR', { midZdr: -2.1 }],
    ['no rain around', { rainAround: 0.01 }],
    ['a ring', { lowInRing: 0.6 }],
    ['a streak behind', { lowBehind: 0.7 }],
    ['a thin streak', { longKm: 12 }],
    ['a hail core in front', { dbzInFront: 74 }],
    ['one-sided wind', wind({ weakerSide: 6 })],
    ['weak turning', wind({ difference: 19 })],
  ])('turns away %s', (_, change) => expect(gradePatch({ ...good, ...change })).toBe(0))
})

describe('findDebris stays silent', () => {
  const silent = (name: string, make: () => DebrisInput) => it(name, () => {
    const { sweep, spots } = findDebris(make(), 0.3)
    expect(spots).toEqual([])
    expect(flagged(sweep)).toBe(0)
  })

  silent('without velocity', () => ({ ...scene(), clean: null }))
  silent('where velocity is folded', () => {
    const input = scene()
    input.clean!.raw.fill(1)
    return input
  })
  silent('over hail without a couplet', () => scene({ rho: 0.7, wind: () => 10 }))
  silent('beside a jet of wind, where only one side departs', () => scene({ wind: (side) => (side > 0 && side < 1.5 ? 30 : 0) }))
  silent('over towers that stand still in strong wind', () => scene({ wind: (_, away) => (away < 1.3 ? 0 : 40) }))
  silent('over ground that stands still inside a couplet', () => scene({ wind: (side, away) => (away < 1.3 ? 0 : couplet(side, away)) }))
  silent('in clear air, with no rain around', () => scene({ rainDbz: 12 }))
  silent('for birds, with low CC everywhere', () => scene({ rainRho: () => 0.6, rainDbz: 33, dbz: 38 }))
  silent('in a weak echo', () => scene({ dbz: 36, rainDbz: 36 }))
  silent('over large wet drops or hail with high ZDR', () => scene({ zdr: 3.5 }))
  silent('for a single noisy gate', () => scene({ radiusKm: 0.2 }))
  silent('for a wide area of low CC', () => scene({ radiusKm: 6 }))
  silent('high above the ground', () => {
    const input = scene()
    return { ref: { ...input.ref, elevationDeg: 8 }, rho: { ...input.rho, elevationDeg: 8 }, zdr: input.zdr, clean: input.clean }
  })
  silent('in a ring of melting snow', meltingRing)
  silent('in a streak of low CC behind a heavy core', streak)
  silent('in the false spike behind very large hail', hailSpike)
  it('for a scan with no beams', () => {
    const none = { azimuthsDeg: new Float32Array(), raw: new Uint16Array() }
    const input = scene()
    expect(findDebris({ ref: { ...input.ref, ...none }, rho: { ...input.rho, ...none }, zdr: null, clean: { ...input.clean!, ...none } }, 0).spots).toEqual([])
  })
})
