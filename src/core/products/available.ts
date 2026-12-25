import type { TiltInfo } from '../../shared/api'
import { infoOf } from './catalog'
import type { Moment, Product } from '../types'

/** What each of our own products is made from. */
const NEEDS: Partial<Record<Product, readonly Moment[]>> = {
  CLEAN: ['VEL'], SRV: ['VEL'], SHEAR: ['VEL'], CREF: ['REF'], DEBRIS: ['REF', 'RHO', 'VEL'],
}
/** The radar's own per-tilt files come for low tilts only. */
const HIGHEST_KDP_DEG = 3.4

/** Airport radars start with T. San Juan (TJUA) is an ordinary radar. */
export const isAirport = (site: string): boolean => site.startsWith('T') && site !== 'TJUA'

/** Whether this product can be asked for at a tilt. The answer can still be that there is none right now. */
export function isAvailable(product: Product, site: string, tilt: TiltInfo): boolean {
  const { by, per } = infoOf(product)
  if (by === 'mrms') return true
  if (by === 'radar') return !isAirport(site) && (per === 'scan' || tilt.elevationDeg <= HIGHEST_KDP_DEG)
  return (NEEDS[product] ?? [product as Moment]).every((m) => tilt.moments.includes(m))
}

/** Why a product cannot be asked for at a tilt, in a few words. Null when it can. */
export function whyNot(product: Product, site: string, tilt: number, tilts: readonly TiltInfo[]): string | null {
  const here = tilts[tilt]
  if (!here || isAvailable(product, site, here)) return null
  if (tilts.some((t) => isAvailable(product, site, t))) return product === 'KDP' ? 'Low tilts only' : 'Not at this tilt'
  return isAirport(site) ? 'Not from airport radars' : 'Not in this scan'
}
