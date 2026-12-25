import { describe, expect, it } from 'vitest'
import { CATALOG, infoOf, MAKERS } from '../src/core/products/catalog'
import { cardOf } from '../src/renderer/card'

// Exact by definition: NIST Special Publication 811 (2008), appendix B.8. 1 mile = 1609.344 m, 1 nautical mile = 1852 m.
const PER_KM = { mi: 1000 / 1609.344, km: 1, nmi: 1000 / 1852 } as const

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

  it('gives the range of Possible debris in the unit of distances, and in miles when none is named', () => {
    const said = (unit: keyof typeof PER_KM) => cardOf('DEBRIS', true, unit).text
    expect(cardOf('DEBRIS', true).text).toBe(infoOf('DEBRIS').help)
    expect(said('mi')).toBe(infoOf('DEBRIS').help)
    expect(said('mi')).toContain('it works between 3 and 80 miles from the radar.')
    expect(said('km')).toContain('it works between 5 and 130 kilometers from the radar.')
    expect(said('nmi')).toContain('it works between 3 and 70 nautical miles from the radar.')
    expect(said('km')).not.toContain('miles')
    expect(cardOf('DEBRIS', false, 'km').text).toBe(said('km'))
    for (const unit of ['mi', 'km', 'nmi'] as const) {
      // Nothing else in the text differs.
      const range = /between (\d+) and (\d+) [a-z ]+ from the radar/
      expect(said(unit).replace(range, ''), unit).toBe(said('mi').replace(range, ''))
      // Debris is looked for from 5 to 130 km out (MIN_KM and MAX_KM in debris.ts). The help gives
      // those as whole numbers of the unit, and never says that it reaches farther than it does.
      const [, near, far] = range.exec(said(unit))!.map(Number)
      expect(Math.abs(near! - 5 * PER_KM[unit]), unit).toBeLessThan(0.5)
      expect(far!, unit).toBeLessThanOrEqual(130 * PER_KM[unit])
      expect(130 * PER_KM[unit] - far!, unit).toBeLessThan(1)
      // No other help names a distance of Hookline's own, so none changes.
      for (const { id } of CATALOG) if (id !== 'DEBRIS') for (const usual of [true, false]) expect(cardOf(id, usual, unit), id).toEqual(cardOf(id, usual))
    }
  })

  it('never lets an estimate of Hookline pass for a measurement', () => {
    for (const { id, by } of CATALOG) expect(cardOf(id, false).by).toBe(by)
    expect(cardOf('SRV', true).madeBy).toBe('Hookline\'s own estimate, not official')
  })
})
