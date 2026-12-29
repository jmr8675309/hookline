import { readUnits, USUAL_UNITS } from '../core/format'
import { PRODUCTS, SIMPLE } from '../core/products/catalog'
import type { Product } from '../core/types'
import type { ViewSettings } from '../shared/api'

export const PANE_COUNTS = [1, 2, 4, 8] as const
export type PaneCount = ViewSettings['panes']
const MOST = 8

/** For maps that were never set. The first two and the first four are what people compare most. */
const FRESH: readonly Product[] = ['REF', 'CLEAN', 'RHO', 'ZDR', 'SRV', 'ROTATION', 'MESHMAX', 'CLASS']
/** The simple view offers six products, two too few for eight maps. */
const FRESH_SIMPLE: readonly Product[] = [...SIMPLE, 'TOPS', 'CREF']

export const FIRST_VIEW: ViewSettings = { simple: true, panes: 1, products: [...FRESH], satellite: null, lightning: false, tropical: true, buoys: false, utc: false, units: USUAL_UNITS }

const unused = (from: readonly Product[], taken: readonly Product[]): Product => from.find((p) => !taken.includes(p)) ?? from[0]!

/** What was saved, with anything missing or damaged put right. */
export function readView(saved: ViewSettings | null): ViewSettings {
  if (!saved) return FIRST_VIEW
  const listed = Array.isArray(saved.products) ? saved.products.slice(0, MOST) : []
  const products = listed.filter((p) => PRODUCTS.includes(p))
  while (products.length < MOST) products.push(unused(FRESH, products))
  return { simple: saved.simple !== false, panes: PANE_COUNTS.includes(saved.panes) ? saved.panes : 1, products, satellite: saved.satellite ?? null, lightning: saved.lightning === true, tropical: saved.tropical !== false, buoys: saved.buoys === true, utc: saved.utc === true, units: readUnits(saved.units) ?? USUAL_UNITS }
}

/** The product of each map on screen. The simple view fills in for products it does not offer, and leaves the full view's choice alone. */
export function shownProducts({ simple, panes, products }: ViewSettings): Product[] {
  const wanted = products.slice(0, panes)
  if (!simple) return wanted
  const taken = wanted.filter((p) => SIMPLE.includes(p))
  return wanted.map((p) => {
    if (SIMPLE.includes(p)) return p
    taken.push(unused(FRESH_SIMPLE, taken))
    return taken.at(-1)!
  })
}

export const withProduct = (view: ViewSettings, pane: number, product: Product): ViewSettings =>
  ({ ...view, products: view.products.map((p, i) => (i === pane ? product : p)) })

/** A map that comes into sight must not repeat one that is already there. */
export function withPanes(view: ViewSettings, panes: PaneCount): ViewSettings {
  const products = [...view.products]
  for (let i = view.panes; i < panes; i++) {
    if (products.slice(0, i).includes(products[i]!)) products[i] = unused(FRESH, products.slice(0, panes))
  }
  return { ...view, panes, products }
}
