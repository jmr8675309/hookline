import { describe, expect, it } from 'vitest'
import { SIMPLE } from '../src/core/products/catalog'
import type { ViewSettings } from '../src/shared/api'
import { FIRST_VIEW, readView, shownProducts, withPanes, withProduct } from '../src/renderer/view'

const view = (more: Partial<ViewSettings>): ViewSettings => ({ ...FIRST_VIEW, ...more })

describe('the saved view', () => {
  it('starts simple, with one map', () => {
    expect(readView(null)).toMatchObject({ simple: true, panes: 1 })
    expect(shownProducts(readView(null))).toEqual(['REF'])
  })
  it('makes the best of a list that is short or damaged', () => {
    const v = readView({ simple: false, panes: 4, products: ['ZDR', 'NOPE', 'ZDR'] } as unknown as ViewSettings)
    expect(v.products).toHaveLength(8)
    expect(v.products[0]).toBe('ZDR')
    expect(v.products).not.toContain('NOPE')
    expect(readView({ simple: false, panes: 3, products: null } as unknown as ViewSettings)).toEqual({ ...FIRST_VIEW, simple: false })
  })
  it('keeps times in UTC when that was chosen, and starts with the time of this computer', () => {
    expect(readView(null).utc).toBe(false)
    expect(readView(view({ utc: true })).utc).toBe(true)
    // A view from before there was such a switch, or a damaged one.
    const { utc, ...old } = view({ simple: false })
    expect(readView(old as ViewSettings).utc).toBe(false)
    expect(readView({ ...old, utc: 'yes' } as unknown as ViewSettings).utc).toBe(false)
  })
  it('keeps the units that were chosen, and starts with miles and miles per hour', () => {
    expect(readView(null).units).toEqual({ speed: 'mph', distance: 'mi' })
    expect(readView(view({ units: { speed: 'kt', distance: 'nmi' } })).units).toEqual({ speed: 'kt', distance: 'nmi' })
    // A view from before there was a choice, or a damaged one.
    const { units, ...old } = view({ simple: false })
    expect(readView(old as ViewSettings).units).toEqual({ speed: 'mph', distance: 'mi' })
    expect(readView({ ...old, units: { speed: 'warp', distance: 'km' } } as unknown as ViewSettings).units).toEqual({ speed: 'mph', distance: 'mi' })
  })
})

describe('products of the maps', () => {
  it('are all different when they were never set', () => {
    for (const simple of [true, false]) for (const panes of [2, 4, 8] as const) {
      expect(new Set(shownProducts(view({ simple, panes }))).size).toBe(panes)
    }
  })
  it('do not repeat what is already on screen when more maps are opened', () => {
    const one = withProduct(view({ simple: false }), 0, 'CLEAN')
    expect(shownProducts(withPanes(one, 2))).toEqual(['CLEAN', 'REF'])
    expect(new Set(shownProducts(withPanes(one, 8))).size).toBe(8)
  })
  it('come back as they were after fewer maps', () => {
    const four = withProduct(withPanes(view({ simple: false }), 4), 3, 'KDP')
    expect(shownProducts(withPanes(withPanes(four, 1), 4))).toEqual(shownProducts(four))
  })
  it('are simple ones in the simple view, and the choice of the full view is kept', () => {
    const full = withProduct(view({ simple: false, panes: 4 }), 2, 'SHEAR')
    const simple = { ...full, simple: true }
    expect(shownProducts(simple).every((p) => SIMPLE.includes(p))).toBe(true)
    expect(new Set(shownProducts(simple)).size).toBe(4)
    expect(shownProducts({ ...simple, simple: false })).toEqual(shownProducts(full))
  })
})
