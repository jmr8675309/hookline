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

  it('says of storm-relative velocity only what holds for every movement that can be taken out', () => {
    const { text } = cardOf('SRV', true)
    // The average is one of three choices, and a typed movement is the same for every scan.
    expect(text).not.toMatch(/average movement of the storms taken out/)
    expect(text).not.toMatch(/at that time/)
    expect(text).toMatch(/^Wind with the movement of storms taken out, so that rotation stands out\./)
    expect(text).toMatch(/the average of all storms, unless you choose one storm or type one under Storms/)
    expect(text).toContain('The heading of the map says whose movement')
    expect(cardOf('SRV', false)).toEqual(cardOf('SRV', true))
    // The card keeps room for its longest text, so this one must not become it.
    const others = CATALOG.filter((p) => p.id !== 'SRV').flatMap((p) => [p.help, p.helpOtherColors ?? ''])
    expect(text.length).toBeLessThan(Math.max(...others.map((t) => t.length)))
  })

  it('never lets an estimate of Hookline pass for a measurement', () => {
    for (const { id, by } of CATALOG) expect(cardOf(id, false).by).toBe(by)
    expect(cardOf('SRV', true).madeBy).toBe('Hookline\'s own estimate, not official')
  })
})
