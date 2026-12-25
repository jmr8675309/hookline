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
    expect(text).toMatch(/^Wind with the movement of storms taken out, so that rotation stands out: their average, unless you choose or type one under Storms\./)
    // What the beam cannot show is said as for plain velocity.
    expect(text).toMatch(/ Wind blowing across the beam does not show, so the real wind can be stronger\.$/)
    expect(cardOf('CLEAN', true).text).toContain('Wind blowing across the beam does not show, so the real wind can be stronger.')
    expect(cardOf('SRV', false)).toEqual(cardOf('SRV', true))
  })

  it('does not make the card taller with the help for storm-relative velocity', () => {
    // The card keeps room for the longest text it can show with the colors in use. With the colors Hookline starts with, that is the `help` of each product, never `helpOtherColors`.
    const shown = (usual: boolean) => CATALOG.filter((p) => p.id !== 'SRV').map((p) => cardOf(p.id, usual).text.length)
    for (const usual of [true, false]) expect(cardOf('SRV', usual).text.length, String(usual)).toBeLessThanOrEqual(Math.max(...shown(usual)))
  })

  it('never lets an estimate of Hookline pass for a measurement', () => {
    for (const { id, by } of CATALOG) expect(cardOf(id, false).by).toBe(by)
    expect(cardOf('SRV', true).madeBy).toBe('Hookline\'s own estimate, not official')
  })
})
