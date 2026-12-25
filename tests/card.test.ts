import { describe, expect, it } from 'vitest'
import { CATALOG, MAKERS } from '../src/core/products/catalog'
import { cardOf } from '../src/renderer/card'

describe('what the card says about a product', () => {
  it('gives the help and the maker of every product', () => {
    for (const { id, help, by } of CATALOG) expect(cardOf(id, true)).toEqual({ text: help, madeBy: MAKERS[by], by })
  })

  it('names no colors of Hookline once other colors are on the map', () => {
    expect(cardOf('CLEAN', true).text).toMatch(/Blue .* orange/)
    expect(cardOf('CLEAN', false).text).not.toMatch(/[Bb]lue|orange/)
    expect(cardOf('CLEAN', false).text).toContain('your own choice')
    // A help that names no colors stays as it is.
    expect(cardOf('TOPS', false)).toEqual(cardOf('TOPS', true))
  })

  it('never lets an estimate of Hookline pass for a measurement', () => {
    for (const { id, by } of CATALOG) expect(cardOf(id, false).by).toBe(by)
    expect(cardOf('SRV', true).madeBy).toBe('Hookline\'s own estimate, not official')
  })
})
