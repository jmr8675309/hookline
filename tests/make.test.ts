import { describe, expect, it } from 'vitest'
import { lacking, make, pictures, recipeFor, type Recipe } from '../src/core/products/make'
import type { Moment, MomentSweep, Tilt } from '../src/core/types'

const sweep = (moment: Moment, deg: number, startMs: number, value = 0): MomentSweep => ({
  moment, elevationDeg: deg, startMs, azimuthsDeg: Float32Array.from({ length: 360 }, (_, i) => i + 0.5), azWidthDeg: 1,
  gateCount: 40, firstGateKm: 2, gateKm: 0.25, scale: 2, offset: 66, raw: new Uint16Array(360 * 40).fill(66 + value * 2),
  ...(moment === 'VEL' ? { nyquistMs: new Float32Array(360).fill(25) } : {}),
})
const tilt = (deg: number, times: Partial<Record<Moment, number>>, more: Partial<Tilt> = {}): Tilt => ({
  elevationDeg: deg, byMoment: Object.fromEntries(Object.entries(times).map(([m, ms]) => [m, sweep(m as Moment, deg, ms)])), ...more,
})
const recipe = <P extends Recipe['product']>(r: Recipe, product: P) => { expect(r.product).toBe(product); return r as Extract<Recipe, { product: P }> }

describe('recipeFor', () => {
  it('cleans velocity with all other velocity sweeps of the scan', () => {
    const low = tilt(0.5, { VEL: 300 })
    const [repeated, high] = [sweep('VEL', 0.5, 0), sweep('VEL', 0.9, 100)]
    const r = recipe(recipeFor('CLEAN', { tilts: [low], velocities: [repeated, high, low.byMoment.VEL!] }, low, 0.4, null), 'CLEAN')
    expect(r.vel).toBe(low.byMoment.VEL)
    expect(r.others).toEqual([repeated, high])
  })

  it('gives shear the reflectivity of its tilt that is nearest in time', () => {
    const early = sweep('REF', 0.5, 20)
    const low = tilt(0.5, { VEL: 40, REF: 300 }, { firstRef: early })
    const clean = make(recipeFor('CLEAN', { tilts: [low], velocities: [] }, low, 0.4, null))
    expect(recipe(recipeFor('SHEAR', { tilts: [low], velocities: [] }, low, 0.4, clean), 'SHEAR').echo).toBe(early)
    low.byMoment.REF!.startMs = 45
    expect(recipe(recipeFor('SHEAR', { tilts: [low], velocities: [] }, low, 0.4, clean), 'SHEAR').echo).toBe(low.byMoment.REF)
  })

  it('makes the composite from the first reflectivity of each tilt, each sweep once', () => {
    const first = sweep('REF', 0.5, 0)
    const tilts = [tilt(0.5, { REF: 300 }, { firstRef: first }), tilt(0.5, { REF: 0 }, { far: true }), tilt(1, { REF: 60 }), tilt(2, { VEL: 90 })]
    expect(recipe(recipeFor('CREF', { tilts, velocities: [] }, tilts[2]!, 0.4, null), 'CREF').refs).toEqual([first, tilts[1]!.byMoment.REF, tilts[2]!.byMoment.REF])
  })
})

describe('lacking', () => {
  const full = tilt(0.5, { REF: 0, RHO: 0, VEL: 73_000 })
  it('tells a radar that never measures something from one angle without it', () => {
    const airport = tilt(0.5, { REF: 0, VEL: 0 })
    expect(lacking('RHO', [airport], airport)).toMatch(/This radar does not measure/)
    expect(lacking('DEBRIS', [airport], airport)).toMatch(/This radar does not measure/)
    expect(lacking('VEL', [airport, tilt(0.5, { REF: 0 }, { far: true })], tilt(0.5, { REF: 0 }))).toMatch(/at this angle/)
    expect(lacking('CREF', [full, tilt(1, { VEL: 0 })], tilt(1, { VEL: 0 }))).toBeNull()
    expect(lacking('DEBRIS', [full], full)).toBeNull()
  })
  it('does not look for debris in wind and echo of two different scans', () => {
    const mixed = tilt(0.5, { REF: 300_000, RHO: 300_000, VEL: 30_000 })
    expect(lacking('DEBRIS', [full, mixed], mixed)).toMatch(/not finished/)
    expect(lacking('CLEAN', [full, mixed], mixed)).toBeNull()
  })
})

describe('pictures', () => {
  const scan = { tilts: [tilt(0.5, { REF: 0, RHO: 0, VEL: 30 }), tilt(4, { REF: 60 })], velocities: [] }
  it('makes what was asked for near an angle, and gives null for what the scan lacks', () => {
    const made = pictures(['REF', 'ZDR', 'CLEAN', 'SHEAR', 'DEBRIS', 'CREF'], scan, 0.6, false, 0.4)
    expect(Object.entries(made).map(([p, s]) => [p, s?.moment])).toEqual([
      ['REF', 'REF'], ['ZDR', undefined], ['CLEAN', 'CLEAN'], ['SHEAR', 'SHEAR'], ['DEBRIS', 'DEBRIS'], ['CREF', 'CREF'],
    ])
    expect(made.REF).toBe(scan.tilts[0]!.byMoment.REF)
  })
  it('makes the composite whatever the angle, and nothing else when no tilt is near', () => {
    const made = pictures(['REF', 'CLEAN', 'CREF'], scan, 19.5, false, 0.4)
    expect(made).toMatchObject({ REF: null, CLEAN: null, CREF: { moment: 'CREF' } })
  })
  it('leaves the speeds of an airport radar as they are, because its files give no limit', () => {
    const airport = tilt(0.5, { REF: 0, VEL: 0 })
    delete airport.byMoment.VEL!.nyquistMs
    airport.byMoment.VEL!.raw.fill(66 + 60) // 30 m/s
    const { CLEAN } = pictures(['CLEAN'], { tilts: [airport], velocities: [airport.byMoment.VEL!] }, 0.5, false, 0.1)
    expect((CLEAN!.raw[0]! - CLEAN!.offset) / CLEAN!.scale).toBe(30)
  })
})
