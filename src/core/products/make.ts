/** Works out this app's own products from the sweeps of one scan. */
import { findTilt } from '../tilts'
import type { Asked, Derived, Moment, MomentSweep, Tilt } from '../types'
import { dealias } from './dealias'
import { findDebris } from './debris'
import { azimuthalShear, composite } from './derive'

/** The page works out storm-relative velocity itself, because it knows how the storms move. */
export type Made = Exclude<Derived, 'SRV'>
/** Without what comes from outside the scan. */
export type FromScan = Moment | Made

const NEEDS: Record<Made, readonly [Moment, ...Moment[]]> = { CLEAN: ['VEL'], SHEAR: ['VEL'], DEBRIS: ['RHO', 'REF', 'VEL'], CREF: ['REF'] }
export const isMade = (product: Asked): product is Made => product in NEEDS
/** The same picture for every tilt. */
export const isWholeScan = (product: Asked): boolean => product === 'CREF'
const needsOf = (product: FromScan): readonly [Moment, ...Moment[]] => (isMade(product) ? NEEDS[product] : [product])

/**
 * Debris is judged from wind and echo together. The radar measures them up to 73 s apart in its
 * slowest scans. Further apart, one of them is from the scan before.
 */
const TOGETHER_MS = 120_000

export interface ScanParts {
  tilts: Tilt[]
  /** All velocity sweeps, also the ones that no tilt holds because they were repeated. */
  velocities: MomentSweep[]
}

/** Everything one product is worked out from, for sending to another thread. */
export type Recipe =
  | { product: 'CLEAN'; vel: MomentSweep; others: MomentSweep[] }
  | { product: 'SHEAR'; clean: MomentSweep; echo: MomentSweep | undefined }
  | { product: 'DEBRIS'; ref: MomentSweep; rho: MomentSweep; zdr: MomentSweep | null; clean: MomentSweep; siteKm: number }
  | { product: 'CREF'; refs: MomentSweep[]; siteKm: number }

/** Why a tilt has no such picture, in words for the user. Null when it has one. */
export function lacking(product: FromScan, tilts: readonly Tilt[], tilt: Tilt): string | null {
  const needs = needsOf(product)
  const has = (t: Tilt) => needs.every((m) => t.byMoment[m])
  if (!tilts.some(has)) return 'This radar does not measure this.'
  if (isWholeScan(product)) return null
  if (!has(tilt)) return 'The radar did not measure this at this angle.'
  const times = needs.map((m) => tilt.byMoment[m]!.startMs)
  return product === 'DEBRIS' && Math.max(...times) - Math.min(...times) > TOGETHER_MS ? 'The radar has not finished this angle yet.' : null
}

/** Only for a tilt that lacks nothing. `clean` is that tilt's CLEAN, for the products made from it. */
export function recipeFor(product: Made, { tilts, velocities }: ScanParts, tilt: Tilt, siteKm: number, clean: MomentSweep | null): Recipe {
  const { REF, VEL, RHO, ZDR } = tilt.byMoment
  switch (product) {
    case 'CLEAN': return { product, vel: VEL!, others: velocities.filter((s) => s !== VEL) }
    case 'SHEAR': {
      const off = (s: MomentSweep) => Math.abs(s.startMs - clean!.startMs)
      return { product, clean: clean!, echo: [REF, tilt.firstRef].filter((s) => s !== undefined).sort((a, b) => off(a) - off(b))[0] }
    }
    case 'DEBRIS': return { product, ref: REF!, rho: RHO!, zdr: ZDR ?? null, clean: clean!, siteKm }
    // The first sweep of a repeated tilt comes closest to the radar's own composite. The far sweep of an airport radar is a tilt of its own.
    case 'CREF': return { product, refs: tilts.flatMap((t) => t.firstRef ?? t.byMoment.REF ?? []), siteKm }
  }
}

/** The tilt nearest to an angle that has what the product needs first. Null when none is close. */
export const tiltFor = (product: FromScan, tilts: Tilt[], elevationDeg: number, far: boolean): Tilt | null =>
  isWholeScan(product) ? (tilts[0] ?? null) : findTilt(tilts, needsOf(product)[0], elevationDeg, far)

export function make(recipe: Recipe): MomentSweep {
  switch (recipe.product) {
    case 'CLEAN': return dealias(recipe.vel, recipe.others)
    case 'SHEAR': return azimuthalShear(recipe.clean, recipe.echo)
    case 'DEBRIS': return findDebris(recipe, recipe.siteKm).sweep
    case 'CREF': return composite(recipe.refs, recipe.siteKm)
  }
}

/** Several products of a past scan at once, near an angle. Null where the scan has none. */
export function pictures(products: readonly FromScan[], scan: ScanParts, elevationDeg: number, far: boolean, siteKm: number): Partial<Record<FromScan, MomentSweep | null>> {
  const cleaned = new Map<Tilt, MomentSweep>()
  const cleanOf = (tilt: Tilt) => {
    const clean = cleaned.get(tilt) ?? make(recipeFor('CLEAN', scan, tilt, siteKm, null))
    cleaned.set(tilt, clean)
    return clean
  }
  return Object.fromEntries(products.map((product) => {
    const tilt = tiltFor(product, scan.tilts, elevationDeg, far)
    if (!tilt || lacking(product, scan.tilts, tilt) !== null) return [product, null]
    if (!isMade(product)) return [product, tilt.byMoment[product]!]
    if (product === 'CLEAN') return [product, cleanOf(tilt)]
    return [product, make(recipeFor(product, scan, tilt, siteKm, product === 'CREF' ? null : cleanOf(tilt)))]
  }))
}
