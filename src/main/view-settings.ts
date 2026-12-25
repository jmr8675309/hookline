import { readUnits, USUAL_UNITS } from '../core/format'
import { PRODUCTS } from '../core/products/catalog'
import type { SatelliteBand } from '../core/satellite'
import type { Product } from '../core/types'
import type { ViewSettings } from '../shared/api'

const PANES: readonly unknown[] = [1, 2, 4, 8]
const MAX_PRODUCTS = 8
const BANDS: readonly unknown[] = ['IR', 'VAPOR', 'VISIBLE'] satisfies SatelliteBand[]
export const isBand = (band: unknown): band is SatelliteBand => BANDS.includes(band)

/** The settings in `saved`, or null when anything in them is not as it should be. */
export function parseView(saved: unknown): ViewSettings | null {
  // Views saved before there was satellite have neither of the two after the products, and older ones than the UTC switch and the choice of units have neither of the last two.
  const { simple, panes, products, satellite = null, lightning = false, utc = false, units = USUAL_UNITS } = (saved ?? {}) as { [K in keyof ViewSettings]?: unknown }
  if (typeof simple !== 'boolean' || !PANES.includes(panes) || !Array.isArray(products) || products.length > MAX_PRODUCTS) return null
  if ((satellite !== null && !isBand(satellite)) || typeof lightning !== 'boolean' || typeof utc !== 'boolean') return null
  // Array.from, because `every` skips gaps.
  if (!Array.from(products as unknown[]).every((p) => PRODUCTS.includes(p as Product))) return null
  const chosen = readUnits(units)
  if (!chosen) return null
  return { simple, panes: panes as ViewSettings['panes'], products: [...products], satellite, lightning, utc, units: chosen }
}
